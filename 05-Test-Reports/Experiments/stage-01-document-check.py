"""Read-only checks of architecture artifacts and preserved Stage00 fingerprints."""
from pathlib import Path
import re, json, hashlib, subprocess, urllib.parse
root=Path(__file__).resolve().parents[2]
expected={
'00-Project-Management':['ARCHITECTURE_SUMMARY_RU'],
'01-System-Architecture':['SYSTEM_ARCHITECTURE','DOMAIN_MODEL','DATABASE_ARCHITECTURE','DATA_DICTIONARY','FILE_STORAGE_ARCHITECTURE','INTEGRATION_BOUNDARIES','MACOS_DESKTOP_APPLICATION_ARCHITECTURE','DEVELOPMENT_PRODUCTION_ARCHITECTURE'],
'02-Business-Workflows':['B2C_CUSTOMER_WORKFLOW','B2B_ORGANIZATION_WORKFLOW','ORDER_LIFECYCLE','ASSET_MANAGEMENT','EMPLOYEE_RESPONSIBILITY','SERVICE_PRICING','FINANCIAL_BOUNDARIES','DOCUMENT_MANAGEMENT','OPERATIONAL_TEST_SCENARIOS'],
'03-Design-System':['OPERATIONAL_UX_ARCHITECTURE','WORKSPACE_NAVIGATION'],
'04-Security':['THREAT_MODEL','ACCESS_CONTROL_ARCHITECTURE','DATA_PROTECTION_ARCHITECTURE','BACKUP_RECOVERY_ARCHITECTURE','PRIMARY_SOURCES_AND_LEGAL_REVIEW']}
checks=[]
def check(name,detail): checks.append({'check':name,'status':'PASS','detail':detail})
for folder,names in expected.items():
 for name in names:
  p=root/'03-Documentation'/folder/(name+'.md')
  assert p.is_file(),str(p)
  assert len(p.read_text().split())>100,str(p)
check('required architecture documents',sum(map(len,expected.values())))
files=list((root/'03-Documentation').rglob('*.md'))+list((root/'05-Test-Reports').rglob('*.md'))+[root/x for x in ['README.md','AGENTS.md','PROJECT_STATUS.md','CONTEXT.md']]
links=0
for p in files:
 text=p.read_text(encoding='utf-8');assert text.count('```')%2==0,('fences',str(p))
 without_code=re.sub(r'```.*?```','',text,flags=re.S)
 for target in re.findall(r'!?\[[^\]]*\]\(([^)]+)\)',without_code):
  target=target.strip().strip('<>')
  if re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:',target) or target.startswith('#'):continue
  target=urllib.parse.unquote(target.split('#')[0]);target=target.split(' "')[0]
  if not target:continue
  assert (p.parent/target).exists(),(str(p.relative_to(root)),target)
  links+=1
check('UTF8, Markdown fences and local links',{'files':len(files),'links':links})
s=(root/'03-Documentation/02-Business-Workflows/OPERATIONAL_TEST_SCENARIOS.md').read_text()
cases=re.findall(r'^## CASE (\d{2}) .*?\n(.*?)(?=^## |\Z)',s,re.M|re.S)
assert [int(n) for n,_ in cases]==list(range(1,33))
labels=['Исходное состояние','Действия','Бизнес-правила','Изменения базы','Файловые операции','История событий','Ошибки','Восстановление','Ожидаемый результат','Критерий приемки']
for n,body in cases:
 for label in labels:assert '| '+label+' |' in body,(n,label)
assert 'NOT EXECUTED' in s
check('operational cases not falsely reported executed',{'cases':32,'requiredFieldsEach':10})
report=(root/'05-Test-Reports/STAGE_01_ARCHITECTURE_REPORT.md').read_text()
assert [int(x) for x in re.findall(r'^## (\d+)\.',report,re.M)]==list(range(1,28))
check('final report sections',27)
dictionary=(root/'03-Documentation/01-System-Architecture/DATA_DICTIONARY.md').read_text()
entities=re.findall(r'^### ([A-Z][A-Za-z]+)$',dictionary,re.M);assert len(entities)==59,len(entities)
check('data entities',len(entities))
manifest=json.loads((root/'05-Test-Reports/Diagrams/manifest.json').read_text())
assert len(manifest)>=12
for item in manifest:
 source=(root/item['source']).read_text()
 blocks=re.findall(r'```mermaid\s*\n(.*?)\n```',source,re.S)
 block=blocks[item['sourceDiagram']-1]
 assert hashlib.sha256(block.encode()).hexdigest()==item['sha256']
 svg=(root/'05-Test-Reports/Diagrams'/item['svg']).read_text()
 assert '<svg' in svg and 'Syntax error' not in svg
check('rendered diagrams match canonical source',len(manifest))
baseline=json.loads((root/'05-Test-Reports/STAGE_01_BASELINE.json').read_text())
for group in ['data','foundation']:
 for name,h in baseline[group].items():assert hashlib.sha256((root/name).read_bytes()).hexdigest()==h,name
 check('unchanged '+group+' SHA256',len(baseline[group]))
assert not subprocess.check_output(['git','ls-files','02-Studio-Data'],cwd=root,text=True).strip()
assert not subprocess.check_output(['git','remote'],cwd=root,text=True).strip()
assert subprocess.run(['git','check-ignore','-q','02-Studio-Data/Database/reschuhe-studio.sqlite'],cwd=root).returncode==0
check('Git data boundary and no remote',True)
print(json.dumps({'status':'PASS','checks':checks},ensure_ascii=False,indent=2))
