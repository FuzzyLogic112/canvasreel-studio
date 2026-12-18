from qa import p,click,txt,snap
from pathlib import Path
p.get_by_text('镜头 01 · 出港',exact=True).first.wait_for(timeout=30000)
p.wait_for_timeout(1500)
snap('demo-final')
click('合成成片')
p.get_by_text("开始合成 15 秒成片",exact=False).first.click(timeout=30000)
try:
 p.get_by_text('已存回画布',exact=False).first.wait_for(timeout=60000)
 with p.expect_download() as dl:
  p.locator('aside').get_by_role('link',name='下载成片').first.click()
 out=Path('../browser-film'+Path(dl.value.suggested_filename).suffix)
 dl.value.save_as(out)
 print(out,out.stat().st_size)
except Exception:
 print(txt()[-800:]);snap('failed-film');raise
