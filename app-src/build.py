import pathlib
d = pathlib.Path(__file__).parent
t = (d/'template.html').read_text()
for key, fn in [('/*CSS*/','style.css'),('/*DATA*/','data.js'),('/*JS*/','app.js')]:
    t = t.replace(key, (d/fn).read_text())
(d.parent/'index.html').write_text(t)
print('built', len(t), 'bytes')
