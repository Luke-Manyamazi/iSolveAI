from playwright.sync_api import sync_playwright
svg=open('logo.svg').read()
with sync_playwright() as p:
    b=p.chromium.launch(); 
    for n in (16,32,48,128,512):
        pg=b.new_page(viewport={'width':n,'height':n})
        pg.set_content(f'<body style="margin:0;background:transparent">{svg.replace("<svg ",f"<svg width=\"{n}\" height=\"{n}\" ")}</body>')
        pg.screenshot(path=f'icon{n}.png',omit_background=True)
    b.close()
