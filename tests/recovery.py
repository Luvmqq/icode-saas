"""Compare a disposable local MySQL backup with an independently restored instance."""
import hashlib
import subprocess
import time
import uuid
import secrets
import os

SOURCE = 'icode-v2-db-1'
TARGET = 'icode-recovery-' + uuid.uuid4().hex[:10]
SQL = 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -uicode -N -B icode'
DUMP = ('MYSQL_PWD="$MYSQL_PASSWORD" mysqldump -uicode --single-transaction '
        '--no-tablespaces --set-gtid-purged=OFF icode')
QUERIES = {
    'subscriptions': 'SELECT * FROM subscription_quota ORDER BY tenant_id,resource',
    'orders': 'SELECT * FROM billing_order ORDER BY id',
    'receipts': 'SELECT * FROM billing_receipt ORDER BY id',
    'balances': 'SELECT * FROM billing_balance ORDER BY tenant_id,resource',
    'labels': 'SELECT id,tenant_id,item_id,token,status FROM print_label ORDER BY id',
    'print_jobs': 'SELECT id,tenant_id,status,quantity,delivered FROM print_order ORDER BY id',
    'stock': 'SELECT * FROM flow_stock ORDER BY item_id',
    'used_coupons': 'SELECT * FROM coupon WHERE used_at IS NOT NULL ORDER BY id',
}

def command(*args, data=None, env=None):
    return subprocess.check_output(['docker', *args], input=data, env=env, timeout=120)

def query(container, sql):
    return command('exec', '-i', container, 'sh', '-c', SQL, data=(sql+';').encode())

def inventory(container):
    return {key:hashlib.sha256(query(container, sql)).digest() for key,sql in QUERIES.items()}

assert command('inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', SOURCE).strip()==b'icode-v2'
assert int(query(SOURCE,'SELECT COUNT(*) FROM coupon WHERE used_at IS NOT NULL'))>0
before = inventory(SOURCE)
backup = command('exec', SOURCE, 'sh', '-c', DUMP)
env = dict(os.environ, MYSQL_PASSWORD=secrets.token_urlsafe(24))
command('run', '--detach', '--name', TARGET, '--network', 'none', '--memory', '440m',
        '-e', 'MYSQL_RANDOM_ROOT_PASSWORD=yes', '-e', 'MYSQL_USER=icode',
        '-e', 'MYSQL_PASSWORD', '-e', 'MYSQL_DATABASE=icode', 'mysql:8.4',
        '--performance-schema=OFF', '--innodb-buffer-pool-size=72M', env=env)
try:
    for _ in range(80):
        try:
            command('exec', TARGET, 'sh', '-c', SQL+' -h127.0.0.1 -e "SELECT 1" 2>/dev/null')
            break
        except subprocess.CalledProcessError:
            time.sleep(1)
    else:
        raise RuntimeError('restore instance did not start')
    command('exec', '-i', TARGET, 'sh', '-c', SQL, data=backup)
    after=inventory(TARGET)
    assert before==after, [k for k in before if before[k]!=after[k]]
    print('PASS restored', ', '.join(before))
finally:
    command('rm','--force','--volumes',TARGET)
