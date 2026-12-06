"""Run read checks against any host. Pass --writes only on isolated staging."""
import json,re,sys,urllib.request,urllib.error
opener=urllib.request.build_opener(); opener.addheaders=[('User-Agent','Daydream-Deployment/1.0')]; urllib.request.install_opener(opener)
host=sys.argv[1].rstrip('/')
def call(path, data=None, method=None):
    r=urllib.request.Request(host+path, data=json.dumps(data).encode() if data is not None else None, headers={'Content-Type':'application/json'},method=method)
    with urllib.request.urlopen(r,timeout=90) as res: return json.load(res)
assert call('/v1/')['status']=='healthy'
listing=call('/v1/dream/list?limit=1')
assert 'total_count' in listing
if listing['dreams']:
    d=listing['dreams'][0]['id']
    assert call('/v1/dream/'+d)['dream']['id']==d
with urllib.request.urlopen(host+'/dream/00000000-0000-0000-0000-000000000000') as res:
    html=res.read().decode()
    js=re.search('src="([^"]+\\.js)"',html)[1]
    with urllib.request.urlopen(host+js) as asset: assert asset.status==200
if '--writes' in sys.argv:
    assert host.startswith('https://daydream2-stage.'), 'Use the dedicated stage for test writes'
    pair=call('/v1/dream/new')['concepts']
    assert len(pair)==2 and all(x['content'].strip() for x in pair)
    d=call('/v1/dream/start',dict(concept_1=pair[0]['content'],concept_2=pair[1]['content']))['dream_id']
    p='/v1/dream/'+d
    assert len(call(p)['concepts'])==3
    assert call(p+'/continue',method='POST')['success']
    c=call(p)['concepts']
    assert len(c)==4 and sum(bool(x['parent1_id'] and x['parent2_id']) for x in c)==2
print('HTTPS, API, navigation and assets OK. Dreams:',listing['total_count'],'; writes tested:', '--writes' in sys.argv)
