"""Validate real offline reference geography without changing source datasets."""
import json
import unittest

from fetch_offline_basemap import (
    PUBLIC, BBOX, clip_line, clip_segment, inside, interior_anchors,
    join_lines, normalized_road, verify_vectors,
)


class GeographyTests(unittest.TestCase):
    def test_complete_real_package_and_unique_names(self):
        geo = json.loads((PUBLIC/'geo/hangzhou_vector.json').read_text('utf-8'))
        self.assertEqual(verify_vectors(geo), {
            'district': 13, 'water': 17, 'subdistrict': 21, 'road': 23,
        })
        self.assertEqual(geo['label_provenance']['osm_elements'], 2144)
        self.assertEqual(len(geo['label_provenance']['osm_sha256']), 64)
        self.assertEqual(geo['label_provenance']['unavailable_roads'], ['金沙大道'])
        for feature in geo['features']:
            props = feature['properties']
            if props['kind'] in ('road', 'subdistrict') or props['name'] == '大运河':
                self.assertTrue(props['osm_ids'])
                self.assertIn('OpenStreetMap', props['source'])
            if props['kind'] in ('road', 'subdistrict'):
                self.assertTrue(props['anchors'])

    def test_visible_district_anchors_stay_inside_real_polygons(self):
        geo = json.loads((PUBLIC/'geo/hangzhou_vector.json').read_text('utf-8'))
        names = {'上城区', '拱墅区', '西湖区', '滨江区', '萧山区', '余杭区', '临平区', '钱塘区'}
        for feature in geo['features']:
            if feature['properties']['name'] not in names:
                continue
            points = feature['properties']['anchors']
            self.assertGreater(len(points), 1)
            for point in points:
                self.assertTrue(inside(point, feature['geometry']))
                self.assertTrue(BBOX[0] <= point[0] <= BBOX[2])
                self.assertTrue(BBOX[1] <= point[1] <= BBOX[3])

    def test_clipped_interior_candidates_exclude_holes(self):
        geometry = {'type': 'Polygon', 'coordinates': [
            [[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]],
            [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]],
        ]}
        points = interior_anchors(geometry, (-2, -2, 2, 2))
        self.assertTrue(points)
        self.assertNotIn([0, 0], points)
        self.assertTrue(all(inside(p, geometry) for p in points))
        self.assertTrue(all(-2 <= p[0] <= 2 and -2 <= p[1] <= 2 for p in points))

    def test_river_clipping_and_fragment_joining_do_not_invent_links(self):
        box = (0, 0, 10, 10)
        segment = clip_segment([-20, 5], [20, 5], box)
        self.assertAlmostEqual(segment[0][0], 0)
        self.assertAlmostEqual(segment[1][0], 10)
        self.assertIsNone(clip_segment([-2, -2], [-1, -1], box))
        fragments = clip_line([[1, 1], [20, 1], [20, 9], [1, 9]], box)
        self.assertEqual(len(fragments), 2)
        self.assertEqual(join_lines([[[0, 0], [1, 1]], [[2, 2], [1, 1]], [[4, 4], [5, 5]]]),
                         [[[0, 0], [1, 1], [2, 2]], [[4, 4], [5, 5]]])

    def test_names_normalize_bilingual_suffixes_without_fabricating_roads(self):
        self.assertEqual(normalized_road({'name': '秋涛路 Qiutao Road'}), '秋涛路')
        self.assertEqual(normalized_road({'name': 'Other', 'name:zh': '延安路'}), '延安路')
        self.assertIsNone(normalized_road({'name': '延安路支路'}))
        self.assertIsNone(normalized_road({}))


if __name__ == '__main__':
    unittest.main()
