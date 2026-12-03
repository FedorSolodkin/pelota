#!/usr/bin/env python3
"""Export existing SQLite data as SQL for a *new, empty* D1 database.
The output contains private notes: handle it as sensitive and delete after import.
"""
import argparse
import sqlite3
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
if args.output.exists():
    parser.error('Output already exists; choose a new file')
conn = sqlite3.connect(f'file:{args.source.resolve()}?mode=ro', uri=True)
conn.row_factory = sqlite3.Row

def sql(v):
    if v is None:
        return 'NULL'
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"

def insert(table, columns, values):
    return f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join(map(sql, values))});\n"

with args.output.open('x', encoding='utf-8') as out:
    args.output.chmod(0o600)
    out.write('-- Run only on a new empty D1 database, after schema.sql.\n')
    for r in conn.execute('SELECT * FROM leads ORDER BY id'):
        phone = ''.join(c for c in r['phone'] if c.isdigit())
        identity = phone + '|' + ' '.join(r['name'].lower().split())
        out.write(insert('leads', ('id','name','phone','address','website','maps','details','source_id','identity','status','available_at'), (r['id'],r['name'],phone,r['address'] or '',r['website'] or '',r['maps'] or '',r['details'] or '',r['source_id'] or '',identity,r['status'],r['available_at'])))
    for r in conn.execute('SELECT calls.*, users.username FROM calls JOIN users ON calls.user_id=users.id ORDER BY calls.id'):
        out.write(insert('calls', ('id','lead_id','operator','result','note','created_at','request_id'), (r['id'],r['lead_id'],'local:' + r['username'],r['result'],r['note'],r['created_at'],'migration-' + str(r['id']))))
print('Migration SQL prepared. Reservations are deliberately released; results and retry times are preserved.')
