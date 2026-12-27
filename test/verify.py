from pathlib import Path
from zipfile import ZipFile
from urllib.parse import unquote
from lxml import etree as e
import json
import sys
zpath, dest, kind = sys.argv[1:4]
fixture=Path('test/fixture')/ (sys.argv[4] if len(sys.argv)>4 else 'course')
dest=Path(dest)
a='http://www.adlnet.org/xsd/adlcp_rootv1p2'
c='http://www.imsproject.org/xsd/imscp_rootv1p1p2'
m='http://www.imsglobal.org/xsd/imsmd_rootv1p2p1'
ns=dict(a=a,c=c,m=m)
with ZipFile(zpath) as z:
    assert z.testzip() is None
    assert len(z.namelist())==len(set(z.namelist()))
    common='course/' if kind=='existing' else ''
    for f in fixture.rglob('*'):
        if f.is_file(): assert z.read(common+f.relative_to(fixture).as_posix()) == f.read_bytes()
    r=e.fromstring(z.read('imsmanifest.xml'))
    assert r.findtext('c:metadata/c:schemaversion',namespaces=ns)=='1.2'
    resource=r.find('.//c:resource',ns)
    assert resource.get(f'{{{a}}}scormtype')=='sco'
    assert resource.get('href')==('course/next.html' if kind=='existing' else 'scorm-wrapper/index.html')
    refs={unquote(n.get('href')) for n in resource.findall('c:file',ns)}
    assert unquote(resource.get('href')) in refs
    assert refs.issubset(set(z.namelist()))
    if kind=='hook':
        item=r.find('.//c:item',ns)
        assert item.get('parameters')=='?lang=en&theme=dark'
        assert item.findtext('c:title',namespaces=ns)=='Module & intro'
        assert item.findtext('a:datafromlms',namespaces=ns)=='Launch <token> & data'
        assert item.findtext('a:masteryscore',namespaces=ns)=='75'
        assert item.findtext('a:maxtimeallowed',namespaces=ns)=='0001:15:00.00'
        assert item.findtext('a:timelimitaction',namespaces=ns)=='continue,message'
        assert r.get('identifier')=='MAN-training-qa' and r.get('version')=='2.3'
        assert r.findtext('.//m:language',namespaces=ns)=='en-US'
        assert r.findtext('.//m:description/m:langstring',namespaces=ns)=='Synthetic & private fixture'
        assert all(i.compress_type==0 for i in z.infolist())
    if kind=='auto':
        config=z.read('scorm-wrapper/config.js').decode('utf-8')
        payload=json.loads(config.split('=',1)[1].strip().rstrip(';'))
        assert payload['mode']=='auto'
        assert payload['rule']
    if kind=='existing': assert not any(n.startswith('scorm-wrapper/') for n in z.namelist())
    z.extractall(dest)
# A composite schema resolves all package namespaces without network access.
composite=f'''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:import namespace="{c}" schemaLocation="imscp_rootv1p1p2.xsd"/><xs:import namespace="{a}" schemaLocation="adlcp_rootv1p2.xsd"/><xs:import namespace="{m}" schemaLocation="imsmd_rootv1p2p1.xsd"/></xs:schema>'''
parser=e.XMLParser(no_network=True,resolve_entities=False)
root=e.fromstring(composite.encode(),parser,base_url=(dest/'combined.xsd').resolve().as_uri())
e.XMLSchema(root).assertValid(r)
print('CRC, bytes, resources & SCORM XSD:',kind)
