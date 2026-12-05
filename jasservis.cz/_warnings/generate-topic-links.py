"""Public section titles only. Run with the existing manual search-index generator."""
from pathlib import Path
from html.parser import HTMLParser
import json,re,sys
ROOT=Path(__file__).resolve().parents[1]
class Sections(HTMLParser):
    def __init__(self):
        super().__init__();self.main=False;self.active=None;self.capture=None;self.title=[];self.rows=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='main':self.main=True
        if not self.main:return
        key=a.get('id','')
        if ((tag=='tr' and key.startswith('polozka-')) or (tag=='article' and key.startswith('infotainment-'))):
            self.active=(tag,key);self.capture=None;self.title=[]
        if self.active and not self.capture and not self.title and tag in ('h2','h3','h4','h5','th'):self.capture=tag
    def handle_data(self,t):
        if self.capture:self.title.append(t)
    def handle_endtag(self,tag):
        if tag==self.capture:self.capture=None
        if self.active and tag==self.active[0]:
            title=' '.join(''.join(self.title).split())
            if title:self.rows.append((self.active[1],title))
            self.active=None;self.capture=None;self.title=[]
        if tag=='main':self.main=False
for lang in [sys.argv[1]]:
    assert lang in ('','en','de')
    base=ROOT/lang; hub=base/'kontrolky-a-vystrazna-hlaseni';pages=json.loads((hub/'site-words.json').read_text())['pages'];rows=[]
    for path,title in pages:
        if path!='cenik/' and not path.startswith('rady-pro-ridice/kontrolky-'):continue
        p=Sections();p.feed((base/path/'index.html').read_text());p.close()
        for key,label in p.rows:
            assert re.fullmatch('[a-z0-9-]+',key)
            rows.append([path+'#'+key,label])
    class Adviser(HTMLParser):
        def __init__(self):super().__init__();self.active=False;self.text=[]
        def handle_starttag(self,t,a):
            if t=='script' and dict(a).get('id')=='advisor-data':self.active=True
        def handle_endtag(self,t):
            if t=='script':self.active=False
        def handle_data(self,t):
            if self.active:self.text.append(t)
    a=Adviser();a.feed((hub/'index.html').read_text());data=json.loads(''.join(a.text))
    aliases=[['rady-pro-ridice/'+k+'/',v] for k,v in data.get('phrases',{}).items()]+[[k+'/',v] for k,v in data.get('services',{}).get('terms',{}).items()]
    print(json.dumps({'rows':rows,'aliases':aliases},ensure_ascii=False,separators=(',',':')))
