from playwright.sync_api import sync_playwright
from pathlib import Path
from PIL import Image
import threading,http.server,sys,os
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def __init__(self,*a,**kw):super().__init__(*a,directory="client/demo-dist",**kw)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=os.getenv('DEMO_URL',f'http://127.0.0.1:{server.server_port}/')
pw=sync_playwright().start()
p=pw.chromium.launch(channel="chrome",args=["--autoplay-policy=no-user-gesture-required"]).new_page(viewport={'width':1440,'height':900})
p.on('pageerror',lambda e:print('error',str(e)[:180]))
p.on('console',lambda e:print('console',e.text[:125]) if e.type=='error' else None)
p.set_default_timeout(10000)
p.goto(url,wait_until='domcontentloaded',timeout=40000)
def snap(name):
 p.wait_for_timeout(600);p.screenshot(path='../'+name+'.png')
 im=Image.open('../'+name+'.png');im.thumbnail((650,430));im.save('../'+name+'-sm.jpg',quality=90)
def txt():return p.locator('body').inner_text()
def click(label):p.get_by_role("button",name=label,exact=True).first.click()
if __name__=='__main__':
 p.wait_for_timeout(2200)
 print(txt()[:270]);snap('can')
 if '镜头 01' in txt():
  click('合成成片');print(txt()[-550:]);snap('compose')
