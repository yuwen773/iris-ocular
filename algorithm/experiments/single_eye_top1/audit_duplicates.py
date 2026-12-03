"""Shortlist possible cross-split image duplicates by perceptual hash."""

import argparse
import csv
import hashlib
import json
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np


def fingerprints(path):
    content = path.read_bytes()
    gray = cv2.imdecode(np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise ValueError(f"Cannot decode {path}")
    x, y, width, height = cv2.boundingRect((gray > 15).astype(np.uint8))
    fundus = gray[y:y + height, x:x + width] if width and height else gray
    hashes = []
    for image in (gray, fundus):
        for border in (0, 0.08):
            h, w = image.shape
            dy, dx = int(h * border), int(w * border)
            crop = image[dy:h - dy, dx:w - dx]
            spectrum = cv2.dct(cv2.resize(crop, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32))
            coefficients = spectrum[:8, :8].ravel()[1:]
            bits = np.packbits(coefficients > np.median(coefficients))
            hashes.append(np.frombuffer(bits.tobytes(), dtype=np.uint64)[0])
    return hashlib.sha256(content).hexdigest(), hashes


@lru_cache(maxsize=5000)
def features(path):
    gray = cv2.imdecode(np.frombuffer(path.read_bytes(), dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    scale = 640 / max(gray.shape)
    gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    points, descriptors = cv2.ORB_create(nfeatures=450).detectAndCompute(gray, None)
    return gray, np.asarray([point.pt for point in points], dtype=np.float32), descriptors


def alignment(first, second):
    _, first_points, first_descriptors = features(first)
    _, second_points, second_descriptors = features(second)
    if first_descriptors is None or second_descriptors is None:
        return 0, None
    pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(first_descriptors, second_descriptors, k=2)
    matches = [m for pair in pairs if len(pair) == 2 for m, n in [pair] if m.distance < 0.77 * n.distance]
    if len(matches) < 12:
        return 0, None
    src = first_points[[match.queryIdx for match in matches]]
    dst = second_points[[match.trainIdx for match in matches]]
    transform, mask = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=3)
    return (int(mask.sum()), transform) if mask is not None else (0, None)


def aligned_detail_correlation(first, second):
    count, transform = alignment(first, second)
    if count < 12:
        return 0.0
    a, _, _ = features(first)
    b, _, _ = features(second)
    a = cv2.warpAffine(a, transform, b.shape[::-1])
    valid = cv2.erode(((a > 20) & (b > 20)).astype(np.uint8), np.ones((21, 21), dtype=np.uint8)).astype(bool)
    if valid.sum() < 0.20 * min(np.count_nonzero(a > 20), np.count_nonzero(b > 20)) or not valid.any():
        return 0.0

    def details(image):
        image = image.astype(np.float32)
        return (cv2.GaussianBlur(image, (0, 0), 0.8) - cv2.GaussianBlur(image, (0, 0), 4.0))[valid]

    first_details, second_details = details(a), details(b)
    if first_details.std() == 0 or second_details.std() == 0:
        return 0.0
    return float(np.corrcoef(first_details, second_details)[0, 1])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("image_root", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("--folds", type=Path, required=True)
    args = parser.parse_args()
    with args.manifest.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    dev = [row for row in rows if row["split"] == "dev"]
    test = [row for row in rows if row["split"] == "test"]
    if len(dev) + len(test) != len(rows) or not dev or not test:
        raise ValueError("Unexpected manifest split")
    if {r["patient_id"] for r in dev} & {r["patient_id"] for r in test}:
        raise ValueError("Patient overlap between splits")

    with args.folds.open(encoding="utf-8", newline="") as stream:
        assignments = list(csv.DictReader(stream))
    folds = {row["patient_id"]: int(row["fold"]) for row in assignments}
    if len(folds) != len(assignments) or set(folds.values()) != set(range(5)):
        raise ValueError("Invalid fold assignments")
    if {row["patient_id"] for row in test} & folds.keys():
        raise ValueError("Held-out patient in development folds")

    dev_sha, dev_hashes = zip(*(fingerprints(args.image_root / r["image_path"]) for r in dev))
    dev_hashes = np.asarray(dev_hashes, dtype=np.uint64)
    dev_folds = np.asarray([folds[row["patient_id"]] for row in dev])
    bit_counts = np.array([value.bit_count() for value in range(256)], dtype=np.uint8)
    candidates = []
    for position, row in enumerate(test + dev):
        within_dev = position >= len(test)
        if within_dev:
            dev_index = position - len(test)
            exact_hash, hashes = dev_sha[dev_index], dev_hashes[dev_index]
        else:
            exact_hash, hashes = fingerprints(args.image_root / row["image_path"])
        distances = np.bitwise_xor(dev_hashes[:, :, None], np.asarray(hashes, dtype=np.uint64))
        distances = bit_counts[distances.view(np.uint8).reshape(len(dev), 4, 4, 8)].sum(axis=-1).min(axis=(1, 2))
        exact_matches = np.asarray([digest == exact_hash for digest in dev_sha])
        eligible = (distances <= 8) | exact_matches
        if within_dev:
            eligible &= (dev_folds != dev_folds[dev_index]) & (np.arange(len(dev)) < dev_index)
        for index in np.flatnonzero(eligible):
            first, second = dev[index]["image_path"], row["image_path"]
            inliers, _ = alignment(args.image_root / first, args.image_root / second)
            candidates.append({
                "first": first, "second": second, "group": "cross_fold" if within_dev else "cross_split",
                "distance": int(distances[index]), "exact": bool(exact_matches[index]), "inliers": inliers,
            })
    result = {"manifest_sha256": hashlib.sha256(args.manifest.read_bytes()).hexdigest(),
              "dev": len(dev), "test": len(test), "threshold": 8,
              "fold_sha256": hashlib.sha256(args.folds.read_bytes()).hexdigest(),
              "review_threshold_inliers": 12,
              "candidates": sorted(candidates, key=lambda pair: (-pair["inliers"], pair["distance"]))}
    args.report.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"{len(candidates)} candidate pairs, {sum(pair['exact'] for pair in candidates)} exact matches")


if __name__ == "__main__":
    main()
