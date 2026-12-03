"""Locate the fundus region of a single-eye photograph and crop away the black border.

The detector works on a downscaled grayscale copy, keeps the run-length
connected component that covers the most pixels, and returns its bounding
box. The box is scaled back to the original resolution and applied to the
untouched source image, so the retina is never resampled twice.

Every failure path returns a reason instead of raising, so a run can fall
back to the original frame and still be audited.
"""
from dataclasses import dataclass, asdict

import numpy as np
from PIL import Image

DETECT_LONG_EDGE = 512
MARGIN_RATIO = 0.02
THRESHOLD_GRID = (4, 6, 8, 10, 12, 16, 20, 25, 32, 40, 50, 64, 80, 100, 128, 160)
MIN_COMPONENT_FRACTION = 0.15
MAX_COMPONENT_FRACTION = 0.95
MIN_FILL_RATIO = 0.55
MIN_SIDE_FRACTION = 0.20
UNCHANGED_FRACTION = 0.99


@dataclass
class CropInfo:
    """Audit record for one crop decision."""

    status: str
    reason: str
    box: tuple | None
    area_fraction: float
    fill_ratio: float
    removed_fraction: float
    threshold: int


def otsu(gray):
    """Return the Otsu threshold of a 2-D uint8 array and its separation strength.

    The separation is the between-class variance of the best split. It is
    zero when the histogram carries no contrast to split on, which is how a
    flat or uniformly dark frame is told apart from a real fundus frame.
    """
    histogram = np.bincount(gray.ravel(), minlength=256).astype(np.float64)
    total = gray.size
    weights = np.cumsum(histogram) / total
    means = np.cumsum(histogram * np.arange(256)) / total
    mean_total = means[-1]
    denominator = weights * (1.0 - weights)
    numerator = (mean_total * weights - means) ** 2
    sigma = np.divide(numerator, denominator, out=np.zeros(256), where=denominator > 0)
    best = int(np.argmax(sigma))
    return best, float(sigma[best])


def otsu_threshold(gray):
    """Return the Otsu intensity threshold of a 2-D uint8 array."""
    return otsu(gray)[0]


def _runs(mask):
    """Return the horizontal True runs of a 2-D boolean mask as row/start/end."""
    height, width = mask.shape
    padded = np.zeros((height, width + 2), dtype=np.int8)
    padded[:, 1:width + 1] = mask
    diff = np.diff(padded, axis=1)
    starts = np.argwhere(diff == 1)
    ends = np.argwhere(diff == -1)
    return starts, ends


def largest_component(mask):
    """Return (box, area, fill_ratio) of the largest connected True region.

    The box is (left, top, right, bottom) with the right and bottom edges
    exclusive. Components are merged with a run-length union-find so the cost
    scales with the number of runs rather than with the pixel count.
    """
    starts, ends = _runs(mask)
    if starts.size == 0:
        return None, 0, 0.0
    rows = starts[:, 0]
    lefts = starts[:, 1]
    rights = ends[:, 1]
    count = len(rows)
    parent = list(range(count))

    def find(node):
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    def union(left, right):
        first, second = find(left), find(right)
        if first != second:
            parent[max(first, second)] = min(first, second)

    previous = []
    index = 0
    for row in range(int(rows[-1]) + 1):
        current = []
        while index < count and rows[index] == row:
            current.append(index)
            index += 1
        cursor = 0
        for candidate in current:
            while cursor < len(previous) and rights[previous[cursor]] <= lefts[candidate]:
                cursor += 1
            probe = cursor
            while probe < len(previous) and lefts[previous[probe]] < rights[candidate]:
                union(previous[probe], candidate)
                probe += 1
        previous = current

    areas = {}
    boxes = {}
    for run in range(count):
        root = find(run)
        length = int(rights[run] - lefts[run])
        areas[root] = areas.get(root, 0) + length
        if root not in boxes:
            boxes[root] = [int(lefts[run]), int(rows[run]), int(rights[run]), int(rows[run]) + 1]
        else:
            box = boxes[root]
            box[0] = min(box[0], int(lefts[run]))
            box[1] = min(box[1], int(rows[run]))
            box[2] = max(box[2], int(rights[run]))
            box[3] = max(box[3], int(rows[run]) + 1)
    root = max(areas, key=areas.get)
    box = boxes[root]
    area = areas[root]
    fill = area / max(1, (box[2] - box[0]) * (box[3] - box[1]))
    return tuple(box), area, fill


def detect_at(gray, level):
    """Detect the fundus region in a grayscale array at one threshold."""
    mask = gray > level
    bright = float(mask.mean())
    if bright <= 0.0:
        return CropInfo('fallback', 'no_pixels_above_threshold', None, 0.0, 0.0, 0.0, level)
    if bright >= 1.0 - 1e-9:
        return CropInfo('unchanged', 'no_dark_border', None, bright, 1.0, 0.0, level)
    box, area, fill = largest_component(mask)
    if box is None:
        return CropInfo('fallback', 'no_connected_region', None, 0.0, 0.0, 0.0, level)
    fraction = area / gray.size
    if fraction < MIN_COMPONENT_FRACTION:
        return CropInfo('fallback', 'region_too_small', None, fraction, fill, 0.0, level)
    if fraction > MAX_COMPONENT_FRACTION:
        return CropInfo('fallback', 'region_fills_frame', None, fraction, fill, 0.0, level)
    if fill < MIN_FILL_RATIO:
        return CropInfo('fallback', 'region_not_compact', None, fraction, fill, 0.0, level)
    return CropInfo('detected', 'fundus_region', tuple(box), fraction, fill, 0.0, level)


def detect_fundus(gray):
    """Detect the fundus region in a grayscale array.

    The black border of a fundus frame sits near zero while the retina is
    far above it, so the thresholds are scanned from the darkest upwards and
    the first one that yields a large compact region wins. Scanning from the
    dark side keeps the whole disc, including the dim periphery that a
    bright optic disc would cut away, and a highlight never passes as the
    fundus because a highlight is both small and not compact.

    Returns a CropInfo whose box is expressed in the coordinates of `gray`.
    """
    threshold, separation = otsu(gray)
    if separation <= 0.0:
        return CropInfo('fallback', 'no_separability', None, 0.0, 0.0, 0.0, threshold)
    levels = sorted(set(THRESHOLD_GRID) | {threshold})
    failures = []
    for level in levels:
        info = detect_at(gray, level)
        if info.status == 'detected':
            return info
        failures.append(info)
    for info in failures:
        if info.reason not in ('no_dark_border', 'region_fills_frame'):
            return info
    return failures[0]


def crop_fundus(image, margin_ratio=MARGIN_RATIO, detect_long_edge=DETECT_LONG_EDGE):
    """Crop the fundus region out of a single-eye photograph.

    Returns (cropped_image, info). On any detection failure the original
    image is returned unchanged and the reason is recorded in the info.
    """
    width, height = image.size
    scale = min(1.0, detect_long_edge / max(width, height))
    small = image.convert('L').resize((max(1, round(width * scale)), max(1, round(height * scale))),
                                      Image.Resampling.BILINEAR)
    detected = detect_fundus(np.asarray(small))
    if detected.status != 'detected':
        return image, detected
    left, top, right, bottom = detected.box
    scale_x, scale_y = width / small.width, height / small.height
    box = (int(np.floor(left * scale_x)), int(np.floor(top * scale_y)),
           int(np.ceil(right * scale_x)), int(np.ceil(bottom * scale_y)))
    margin = int(round(margin_ratio * max(box[2] - box[0], box[3] - box[1])))
    box = (max(0, box[0] - margin), max(0, box[1] - margin),
           min(width, box[2] + margin), min(height, box[3] + margin))
    box_w, box_h = box[2] - box[0], box[3] - box[1]
    if min(box_w, box_h) < MIN_SIDE_FRACTION * min(width, height):
        return image, CropInfo('fallback', 'crop_side_too_small', box, detected.area_fraction,
                               detected.fill_ratio, 0.0, detected.threshold)
    kept = (box_w * box_h) / (width * height)
    removed = 1.0 - kept
    if box_w >= width * UNCHANGED_FRACTION and box_h >= height * UNCHANGED_FRACTION:
        return image, CropInfo('unchanged', 'fundus_already_fills_frame', box, detected.area_fraction,
                               detected.fill_ratio, removed, detected.threshold)
    return image.crop(box), CropInfo('cropped', 'fundus_region', box, detected.area_fraction,
                                     detected.fill_ratio, removed, detected.threshold)


def to_dict(info):
    """Serialise a CropInfo for the JSON receipts."""
    payload = asdict(info)
    payload['box'] = list(info.box) if info.box is not None else None
    return payload
