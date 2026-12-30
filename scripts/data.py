"""Writes the rows of the made-up tables, and how Druid is to load each one.
data.py <folder> <version>"""
import json, os, random, sys
from datetime import datetime, timedelta

folder, version = sys.argv[1], tuple(int(p) for p in sys.argv[2].split('.'))
os.makedirs(folder, exist_ok=True)
random.seed(7)


def table(name, columns, rows, metrics=None, time='at', rollup=False, file=None, segments='ALL'):
    file = file or name
    with open(f'{folder}/{file}.json', 'w') as out:
        for row in rows: out.write(json.dumps(row, ensure_ascii=False) + '\n')
    spec = {'type': 'index_parallel', 'spec': {
        'dataSchema': {'dataSource': name, 'timestampSpec': {'column': time, 'format': 'iso', 'missingValue': None},
                       'dimensionsSpec': {'dimensions': columns}, 'metricsSpec': metrics or [],
                       'granularitySpec': {'segmentGranularity': segments, 'queryGranularity': 'NONE', 'rollup': rollup}},
        'ioConfig': {'type': 'index_parallel', 'inputSource': {'type': 'local', 'baseDir': '/data', 'filter': f'{file}.json'},
                     'inputFormat': {'type': 'json'}},
        'tuningConfig': {'type': 'index_parallel', 'partitionsSpec': {'type': 'dynamic'}, 'maxNumConcurrentSubTasks': 1}}}
    with open(f'{folder}/{file}.spec', 'w') as out: json.dump(spec, out, ensure_ascii=False)


long, double, text = (lambda n: {'type': 'long', 'name': n}), (lambda n: {'type': 'double', 'name': n}), (lambda n: {'type': 'string', 'name': n})
real = lambda n: {'type': 'float', 'name': n}
table('orders', [long('id'), long('customer_id'), text('status'), double('total'), double('discount'), text('delivered_on'), long('seen_ms')], [
    {'at': '2024-01-31T23:59:59.500Z', 'id': 1, 'customer_id': 1, 'status': 'completed', 'total': 10.5, 'discount': 1, 'delivered_on': '2024-01-31', 'seen_ms': 1706745599500},
    {'at': '2024-02-29T00:00:00Z', 'id': 2, 'customer_id': 2, 'status': 'Pending', 'total': -3.25, 'discount': 1, 'delivered_on': '2024-02-29', 'seen_ms': 1709164800000},
    {'at': '2024-03-01T00:30:00Z', 'id': 3, 'customer_id': None, 'status': None, 'total': None, 'discount': None, 'delivered_on': None, 'seen_ms': None},
    {'at': '2024-03-01T00:30:00Z', 'id': 4, 'customer_id': 99, 'status': '', 'total': 0, 'discount': 0, 'delivered_on': '', 'seen_ms': 0},
    {'at': '1965-05-01T00:00:00Z', 'id': 5, 'customer_id': 1, 'status': 'pending', 'total': 150, 'discount': 1, 'delivered_on': '1965-05-01', 'seen_ms': -147312000000},
])
table('customers', [long('id'), text('city')], [{'at': '2020-01-01T00:00:00Z', 'id': i, 'city': c} for i, c in [(1, 'Riyadh'), (2, 'Jeddah'), (3, None), (4, 'Riyadh'), (9, 'Dammam')]])
table('city', [long('id'), text('city'), double('area')], [{'at': '2020-01-01T00:00:00Z', 'id': i, 'city': c, 'area': a} for i, c, a in [(1, 'Riyadh', 1000000.0), (2, 'Jeddah', 1000000.01), (3, None, 1000000.02)]])
table('order_items', [long('customer_id'), text('sku')], [{'at': '2020-01-01T00:00:00Z', 'customer_id': c, 'sku': k} for c, k in [(1, 'x'), (1, 'y'), (2, 'x'), (4, 'z'), (None, 'x'), (99, 'x'), (2, 'x')]])
table('Odd "Name', [long('Mixed Case'), text('{p}'), text('طلب'), text('a"b'), text('EXPR$0')], [{'at': '2020-01-01T00:00:00Z', 'Mixed Case': 7, '{p}': 'a {X} b', 'طلب': 'نعم', 'a"b': 'q', 'EXPR$0': 'e'}], file='odd')
table('طلبات', [long('رقم')], [{'at': '2020-01-01T00:00:00Z', 'رقم': n} for n in (1, 2, 3)], file='arabic')
table('words', [long('id'), text('word')], [{'at': '2020-01-01T00:00:00Z', 'id': i, 'word': w} for i, w in enumerate(['pending', 'PENDING', 'أحمد', 'احمد', 'Café', 'cafe', 'apple', 'two\nlines', "it's", 'a\\b', '50%', 'a_b', '"', '\t', '\u2028', '😀', ' x ', 'x' * 40000], 1)])
kinds = [long('a_long'), long('a_bool'), real('a_float'), double('a_double'), text('a_text'), text('a_many')]
one = {'at': '2024-05-06T07:08:09.123Z', 'a_long': 9223372036854775807, 'a_bool': True, 'a_float': 0.1, 'a_double': 80.0, 'a_text': 'late', 'a_many': ['b', 'a'],
       'a_json': {'b': 1, 'a': [1, 2.5, 'ب']}, 'a_longs': [1, None, 3], 'a_texts': ['x', None, 'y"z'], 'a_doubles': [1.5, 2]}
two = {'at': '2024-05-06T00:00:00Z', 'a_long': -5, 'a_bool': False, 'a_float': 16777217, 'a_double': 1e30, 'a_text': '', 'a_many': 'c', 'a_json': 'plain', 'a_longs': [], 'a_texts': None, 'a_doubles': [None]}
three = {'at': '2024-05-07T00:00:00Z', 'a_long': None, 'a_bool': None, 'a_float': None, 'a_double': None, 'a_text': None, 'a_many': None, 'a_json': None, 'a_longs': None, 'a_texts': None, 'a_doubles': None}
kinds.append({'type': 'json', 'name': 'a_json'})
if version >= (28,): kinds += [{'type': 'auto', 'name': n} for n in ('a_longs', 'a_texts', 'a_doubles')]
table('kinds', kinds, [one, two, three])
table('rolled', [text('page')], [{'at': f'2024-01-0{1 + i % 5}T10:00:00Z', 'page': 'pq'[i % 2], 'who': f'u{i % 40}', 'spent': i * 0.5} for i in range(200)],
      metrics=[{'type': 'count', 'name': 'hits'}, {'type': 'doubleSum', 'name': 'spent', 'fieldName': 'spent'}, {'type': 'hyperUnique', 'name': 'people', 'fieldName': 'who'}], rollup=True)
start = datetime(2019, 1, 1)
table('days', [long('n')], [{'at': (start + timedelta(days=i, seconds=86399)).isoformat() + 'Z', 'n': i} for i in range(5114)])
table('big', [long('id'), text('grp'), long('few'), double('amount'), text('note')], [
    {'at': (datetime(2023, 1, 1) + timedelta(minutes=4 * i)).isoformat() + 'Z', 'id': i, 'grp': f'g{i % 150000}', 'few': i % 7, 'amount': random.randrange(0, 100000) / 100, 'note': 'n' * (i % 50)} for i in range(250000)], segments='YEAR')
print(sorted(os.listdir(folder)))
