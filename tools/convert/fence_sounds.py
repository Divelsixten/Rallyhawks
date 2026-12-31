"""Mixes the crash of a fence from single CC0 recordings: python3 fence_sounds.py <npm package game-sound-effects/public/sounds>
A blow, boards that snap within a tenth of a second, then pieces that clatter to the ground. Needs numpy and ffmpeg."""
import json, subprocess, sys
import numpy as np

SR, SRC, OUT = 48000, sys.argv[1], 'public/audio'
rnd = np.random.default_rng(12)

def load(name, pitch=1.0):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f'{SRC}/{name}.mp3', '-ac', '1', '-ar', str(int(SR / pitch)), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, 'f4')
    start = np.argmax(np.abs(a) > .08 * np.abs(a).max())
    a = a[max(0, start - 48):].copy()
    a[-400:] *= np.linspace(1, 0, 400)
    return a / np.abs(a).max()

pick = lambda names: names[rnd.integers(len(names))]
planks = [f'impact-sounds/impactPlank_medium_00{i}' for i in range(5)]
heavy = [f'impact-sounds/impactWood_heavy_00{i}' for i in range(5)]
light = [f'impact-sounds/impactWood_light_00{i}' for i in range(5)]
snaps = [f'opengameart/wood_chop-{i}' for i in (2, 4)]
splits = [f'opengameart/wood_chop-{i}' for i in (3, 5)]
bars = [f'impact-sounds/impactMetal_medium_00{i}' for i in range(5)]
clangs = [f'impact-sounds/impactMetal_heavy_00{i}' for i in range(5)]

def crash(blow, breaks, falls, seconds):
    out = np.zeros(int(SR * seconds))
    def put(name, at, level, pitch):
        a, i = load(name, pitch), int(at * SR)
        n = min(len(a), len(out) - i)
        out[i:i + n] += a[:n] * level
    for names, level, pitch in blow: put(pick(names), 0, level, pitch * rnd.uniform(.93, 1.07))
    for k in range(6): put(pick(pick(breaks)), .012 + k * .021 + rnd.uniform(0, .012), .75 - .06 * k, rnd.uniform(.7, 1.15))
    at = .2
    for k in range(9):
        put(pick(pick(falls)), at, .42 * .84 ** k * rnd.uniform(.6, 1.1), rnd.uniform(.75, 1.35))
        at += rnd.uniform(.03, .13)
    f = np.fft.rfftfreq(len(out), 1 / SR)  # nothing piercing: soft above 5 kHz
    out = np.fft.irfft(np.fft.rfft(out) / np.sqrt(1 + (f / 5000) ** 4), len(out))
    out = np.tanh(out * 1.5)
    out[-4800:] *= np.linspace(1, 0, 4800)
    return out / np.abs(out).max() * .9

made = {}
for i in range(4): made[f'A_Fence_Wood_0{i + 1}'] = crash([(heavy, 1, .7), (planks, .8, .85), (snaps, .8, .8)], [snaps, snaps, splits, planks], [planks, light, light], 1.25)
for i in range(2): made[f'A_Fence_Iron_0{i + 1}'] = crash([(clangs, 1, .6), (heavy, .8, .6)], [clangs, bars], [bars, clangs], 1.1)
manifest = json.load(open(f'{OUT}/manifest.json'))
for name, a in made.items():
    for ext, codec in (('opus', ['-c:a', 'libopus', '-b:a', '64k']), ('m4a', ['-c:a', 'aac', '-b:a', '96k'])):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', *codec, f'{OUT}/{name}.{ext}'], input=a.astype('f4').tobytes(), check=True)
    manifest['sounds'][name] = {'kind': 'sfx', 'loop': False, 'ch': 1, 'dur': round(len(a) / SR, 5), 'db': 0, 'lufs': -16}
    print(name, 'rms', round(20 * np.log10(np.sqrt((a[:SR // 4] ** 2).mean())), 1), 'dB')
json.dump(manifest, open(f'{OUT}/manifest.json', 'w'), separators=(',', ':'))
