"""Emit data-only SQL on stdout for a fresh database with migration 0001 applied."""
import sqlite3, sys
from pathlib import Path
db=sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro',uri=True)
assert db.execute('pragma integrity_check').fetchall()==[('ok',)]
assert not db.execute('pragma foreign_key_check').fetchall()
print('PRAGMA defer_foreign_keys=ON;')
for table in ('alembic_version','dreams','concepts'):
    cols=[row[1] for row in db.execute('pragma table_info('+table+')')]
    for row in db.execute('select '+','.join('quote('+c+')' for c in cols)+' from '+table+' order by rowid'):
        print('INSERT INTO '+table+'('+','.join(cols)+') VALUES('+','.join(row)+');')
