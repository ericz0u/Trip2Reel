import pathlib, re
root = pathlib.Path(__file__).parent
src = root / 'src'
nm = root / "node_modules"
libs = [
    nm / 'jszip/dist/jszip.min.js',
    nm / 'exifr/dist/full.umd.js',
    nm / 'mp4-muxer/build/mp4-muxer.js',
    nm / 'heic2any/dist/heic2any.min.js',
]
def safe(js): return js.replace('</script', '<\\/script')
lib_tags = '\n'.join(f'<script>/* {p.name} */\n{safe(p.read_text())}\n</script>' for p in libs)
app = '\n'.join(safe(f.read_text()) for f in sorted(src.glob('*.js')))
html = (src / 'index.html').read_text()
html = html.replace('<!--LIBS-->', lib_tags).replace('/*APP*/', app)
out = root / 'dist'
out.mkdir(parents=True, exist_ok=True)
(out / 'TripReel.html').write_text(html)
print('built', len(html) // 1024, 'KB')
