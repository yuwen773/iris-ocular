"""Check the fundus crop on synthetic frames before it is applied to the dataset."""
import unittest

import numpy as np
from PIL import Image

from retina_crop import (crop_fundus, detect_fundus, largest_component, otsu_threshold)


def disc_frame(width, height, centre, radius, brightness=170):
    """A bright disc on a black background."""
    array = np.zeros((height, width), dtype=np.uint8)
    ys, xs = np.ogrid[:height, :width]
    inside = (xs - centre[0]) ** 2 + (ys - centre[1]) ** 2 <= radius ** 2
    array[inside] = brightness
    return Image.fromarray(array).convert('RGB')


class OtsuTest(unittest.TestCase):
    def test_threshold_separates_a_bimodal_histogram(self):
        array = np.concatenate([np.zeros(900, dtype=np.uint8), np.full(100, 200, dtype=np.uint8)])
        threshold = otsu_threshold(array)
        self.assertTrue(0 <= threshold <= 199)
        self.assertEqual(int((array > threshold).sum()), 100)

    def test_uniform_image_has_a_valid_threshold(self):
        threshold = otsu_threshold(np.full((32, 32), 7, dtype=np.uint8))
        self.assertTrue(0 <= threshold <= 255)


class LargestComponentTest(unittest.TestCase):
    def test_picks_the_bigger_blob(self):
        mask = np.zeros((40, 40), dtype=bool)
        mask[2:6, 2:6] = True
        mask[20:34, 20:34] = True
        box, area, fill = largest_component(mask)
        self.assertEqual(box, (20, 20, 34, 34))
        self.assertEqual(area, 196)
        self.assertAlmostEqual(fill, 1.0)

    def test_returns_nothing_for_an_empty_mask(self):
        self.assertEqual(largest_component(np.zeros((10, 10), dtype=bool)), (None, 0, 0.0))


class CropFundusTest(unittest.TestCase):
    def test_crops_a_centred_disc_to_its_border(self):
        image = disc_frame(400, 300, (200, 150), 100)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'cropped')
        self.assertEqual(cropped.size, (209, 209))
        self.assertAlmostEqual(info.removed_fraction, 1 - (209 * 209) / (400 * 300), places=4)
        self.assertAlmostEqual(info.fill_ratio, np.pi / 4, delta=0.05)

    def test_crop_never_leaves_the_frame(self):
        image = disc_frame(320, 320, (60, 160), 120)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'cropped')
        self.assertGreaterEqual(info.box[0], 0)
        self.assertGreaterEqual(info.box[1], 0)
        self.assertLessEqual(info.box[2], 320)
        self.assertLessEqual(info.box[3], 320)

    def test_a_corner_disc_is_too_small_to_crop(self):
        image = disc_frame(320, 320, (10, 10), 90)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'fallback')
        self.assertEqual(info.reason, 'region_too_small')
        self.assertEqual(cropped.size, (320, 320))

    def test_a_disc_touching_the_edge_keeps_the_visible_part(self):
        image = disc_frame(320, 320, (160, 30), 120)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'cropped')
        self.assertEqual(info.box[1], 0)
        self.assertGreater(info.box[2], 280)
        self.assertLess(info.box[3], 320)

    def test_a_disc_that_fills_the_frame_is_left_alone(self):
        image = disc_frame(400, 400, (200, 200), 200)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'unchanged')
        self.assertEqual(cropped.size, image.size)

    def test_a_dark_frame_falls_back(self):
        array = np.full((160, 160, 3), 4, dtype=np.uint8)
        cropped, info = crop_fundus(Image.fromarray(array))
        self.assertEqual(info.status, 'fallback')
        self.assertEqual(info.reason, 'no_separability')
        self.assertEqual(cropped.size, (160, 160))

    def test_a_dim_frame_is_still_located(self):
        image = disc_frame(400, 400, (200, 200), 120, brightness=25)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'cropped')
        self.assertEqual(cropped.size[0], cropped.size[1])

    def test_a_flat_frame_is_left_alone(self):
        array = np.full((160, 160, 3), 90, dtype=np.uint8)
        cropped, info = crop_fundus(Image.fromarray(array))
        self.assertEqual(info.status, 'fallback')
        self.assertEqual(info.reason, 'no_separability')
        self.assertEqual(cropped.size, (160, 160))

    def test_a_small_highlight_is_not_treated_as_the_fundus(self):
        image = disc_frame(400, 400, (40, 40), 12, brightness=250)
        cropped, info = crop_fundus(image)
        self.assertEqual(info.status, 'fallback')
        self.assertEqual(info.reason, 'region_too_small')
        self.assertEqual(cropped.size, (400, 400))

    def test_a_thin_region_is_not_treated_as_the_fundus(self):
        array = np.zeros((200, 200), dtype=np.uint8)
        for index in range(200):
            array[index, max(0, index - 20):index + 20] = 180
        cropped, info = crop_fundus(Image.fromarray(array).convert('RGB'))
        self.assertEqual(info.status, 'fallback')
        self.assertEqual(info.reason, 'region_not_compact')
        self.assertEqual(cropped.size, (200, 200))

    def test_the_same_input_always_gives_the_same_box(self):
        image = disc_frame(400, 300, (200, 150), 100)
        first = crop_fundus(image)[1]
        second = crop_fundus(image)[1]
        self.assertEqual(first.box, second.box)

    def test_detection_reports_the_area_it_covered(self):
        gray = np.zeros((100, 100), dtype=np.uint8)
        gray[10:90, 10:90] = 120
        info = detect_fundus(gray)
        self.assertEqual(info.status, 'detected')
        self.assertAlmostEqual(info.area_fraction, 0.64, places=4)
        self.assertEqual(info.box, (10, 10, 90, 90))


if __name__ == '__main__':
    unittest.main()
