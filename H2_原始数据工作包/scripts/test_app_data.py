"""Guard the app's source semantics, geometry and complete offline package."""
import json
import unittest
from build_app_data import OUT, SOURCE, analyze, bias, correlation, mean_slice
from fetch_offline_basemap import PUBLIC, gcj02_to_wgs84, wgs84_to_gcj02, tile_keys, valid_image, close_water_rings


def read(name):
    return json.loads((OUT/name).read_text('utf-8'))


class AppDataTests(unittest.TestCase):
    def test_complete_cube_and_holiday_exclusion(self):
        for name in ('weekday','weekend','holiday'):
            data=read(name+'.json')
            self.assertEqual(len(data['in']),80)
            self.assertTrue(all(len(v)==73 for v in data['in']+data['out']+data['status']))
            self.assertEqual(len(data['dates']),data['days'])
            if name=='weekday': self.assertNotIn('2019-01-01',data['dates'])
            if name=='holiday': self.assertEqual(data['dates'],['2019-01-01'])
        self.assertEqual(len(list((OUT/'daily').glob('*.json'))),25)

    def test_means_match_daily_values_and_separate_fengqi(self):
        for name in ('weekday','weekend','holiday'):
            data=read(name+'.json'); days=[read('daily/'+d+'.json') for d in data['dates']]
            for n in (0,10,51,79):
                for t in (0,11,47,72):
                    for channel in ('in','out'):
                        self.assertAlmostEqual(data[channel][n][t],sum(d[channel][n][t] for d in days)/len(days))
        stations=read('stations.json')['nodes']
        self.assertEqual(stations[10]['name_2019'],stations[51]['name_2019'])
        self.assertNotEqual(read('weekday.json')['in'][10],read('weekday.json')['in'][51])

    def test_missing_not_zero_and_constant_similarity_null(self):
        a={'in':[[None]*73 for _ in range(80)],'out':[[None]*73 for _ in range(80)]}
        b={'in':[[0]*73 for _ in range(80)],'out':[[0]*73 for _ in range(80)]}
        result=mean_slice([a,b]);self.assertEqual(result['samples'][0][0],1)
        self.assertEqual(result['status'][0][0],'observed_zero')
        self.assertEqual(mean_slice([a])['status'][0][0],'missing')
        self.assertIsNone(bias(0,0));self.assertIsNone(correlation([1,1],[2,2]))

    def test_analytics_matches_generated_means(self):
        times=read('metadata.json')['app']['times'];analytics=read('analytics.json')
        for group in ('weekday','weekend','holiday'):
            self.assertEqual(analyze(read(group+'.json'),times),analytics['groups'][group])

    def test_source_quality_is_preserved(self):
        self.assertEqual(read('quality_report.json'),json.loads((SOURCE/'quality_report.json').read_text('utf-8')))


class BasemapTests(unittest.TestCase):
    def test_water_members_join_without_invented_segments(self):
        def feature(coords):
            return {'type':'Feature','properties':{'kind':'water','name':'lake','osm_id':1},'geometry':{'type':'LineString','coordinates':coords}}
        result=close_water_rings([feature([[0,0],[1,0]]),feature([[0,1],[1,0]]),feature([[0,0],[0,1]])])
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]['geometry']['type'],'Polygon')
        self.assertEqual(len(result[0]['geometry']['coordinates'][0]),4)

    def test_coordinate_inverse(self):
        for lon,lat in [(120.234391,30.167585),(120.16,30.269),(120.44,30.44)]:
            x,y=wgs84_to_gcj02(*gcj02_to_wgs84(lon,lat))
            self.assertAlmostEqual(x,lon,places=9);self.assertAlmostEqual(y,lat,places=9)

    def test_complete_tiles_and_vectors(self):
        keys=list(tile_keys());self.assertEqual(len(keys),1192)
        for theme,z,x,y in keys:
            self.assertTrue(valid_image((PUBLIC/f'tiles/{theme}/{z}/{x}/{y}.jpg').read_bytes()))
        geo=json.loads((PUBLIC/'geo/hangzhou_vector.json').read_text('utf-8'))
        self.assertTrue({'西湖','湘湖','钱塘江'} <= {f['properties']['name'] for f in geo['features']})
        self.assertTrue(any(f['properties']['kind']=='district' for f in geo['features']))
        for name in ('西湖','湘湖'):
            self.assertTrue(any(f['properties']['name']==name and f['geometry']['type']=='Polygon' for f in geo['features']))


if __name__=='__main__':
    unittest.main()
