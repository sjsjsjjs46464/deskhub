"""把 record-demo.mjs 录下的帧合成 README 用的 GIF。

用法：python scripts/make-gif.py [en|zh，默认 en]    英文 → docs/，中文 → docs/zh/
- 按真实时间重采样成固定帧率（录屏接口只在画面变化时出帧，静止时用上一帧补足时长）
- 所有帧共用一套调色板，不抖动：画面不闪、文件也小
- 相邻相同的帧合并成一帧、延长停留时间
需要 Pillow。
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

root = Path(__file__).resolve().parent.parent
lang = 'zh' if len(sys.argv) > 1 and sys.argv[1] == 'zh' else 'en'
rec = root / 'dist' / 'rec' / lang
out = root / 'docs' / ('zh' if lang == 'zh' else '')
FPS = 15
END_HOLD = 1.2     # 每段结尾多停一会儿再循环
# 每段裁哪块（录屏是 1280×720）、输出多宽：面板那几段裁掉两边空白；通知那段只要右边一块
CROP = {'4-notify': ((400, 0, 1280, 712), 760)}
DEFAULT = ((40, 0, 1240, 712), 960)

for d in sorted(p for p in rec.iterdir() if (p / 'frames.json').exists()):
    meta = json.loads((d / 'frames.json').read_text(encoding='utf-8'))
    frames = meta['frames']
    box, width = CROP.get(d.name, DEFAULT)
    t0, t_end = frames[0]['t'], meta['end']
    picks, k, t = [], 0, t0
    while t <= t_end:
        while k + 1 < len(frames) and frames[k + 1]['t'] <= t:
            k += 1
        picks.append(k)
        t += 1 / FPS
    imgs, cache = [], {}
    for k in picks:
        if k not in cache:
            im = Image.open(d / frames[k]['file']).convert('RGB').crop(box)
            cache[k] = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        imgs.append(cache[k])
    sample = [imgs[i] for i in range(0, len(imgs), max(1, len(imgs) // 10))]
    strip = Image.new('RGB', (width, sum(im.height for im in sample)))
    y = 0
    for im in sample:
        strip.paste(im, (0, y))
        y += im.height
    pal = strip.quantize(colors=192, method=Image.Quantize.MEDIANCUT)
    q = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in imgs]
    out_frames, durs = [], []
    step = round(1000 / FPS)
    for im in q:
        if out_frames and ImageChops.difference(im.convert('RGB'), out_frames[-1].convert('RGB')).getbbox() is None:
            durs[-1] += step
        else:
            out_frames.append(im)
            durs.append(step)
    durs[-1] += int(END_HOLD * 1000)
    out.mkdir(parents=True, exist_ok=True)
    dst = out / f'{d.name}.gif'
    out_frames[0].save(dst, save_all=True, append_images=out_frames[1:], duration=durs, loop=0, optimize=True, disposal=1)
    print(f'{dst.name}: {len(out_frames)} 帧, {sum(durs) / 1000:.1f} 秒, {dst.stat().st_size / 1024:.0f} KB')
