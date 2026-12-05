"""Room, mic and noise for the wake word clips: pitch/speed, echo, noise (colored, music-like, babble), gain.
Every background here is made from numbers or from our own TTS clips: no third-party recordings."""

import numpy as np
from scipy.signal import fftconvolve, lfilter, butter, resample

SR = 16000


def colored(n, rng, kind):
    w = rng.standard_normal(n)
    if kind == "white":
        return w
    f = np.fft.rfft(w)
    fr = np.arange(len(f)) + 1.0
    f = f / (np.sqrt(fr) if kind == "pink" else fr)
    x = np.fft.irfft(f, n)
    return x / (np.std(x) + 1e-9)


def music(n, rng):
    """Chords and a beat: a stand-in for music under a TV show or in a dorm."""
    x = np.zeros(n)
    t = np.arange(n) / SR
    beat = rng.uniform(0.35, 0.7)
    pos = 0.0
    while pos * SR < n:
        root = 110 * 2 ** (rng.integers(0, 24) / 12)
        dur = beat * rng.choice([1, 2, 4])
        a, b = int(pos * SR), min(n, int((pos + dur) * SR))
        tt = t[a:b] - pos
        env = np.exp(-tt * rng.uniform(1, 5))
        for iv in rng.choice([0, 3, 4, 7, 10, 12], size=3, replace=False):
            f0 = root * 2 ** (iv / 12)
            for h in range(1, 5):
                x[a:b] += env * np.sin(2 * np.pi * f0 * h * tt + rng.uniform(0, 6)) / h ** 1.5
        k = int(pos * SR)
        if rng.random() < 0.7 and k + 800 < n:  # drum hit
            x[k : k + 800] += rng.standard_normal(800) * np.exp(-np.arange(800) / 120) * 2
        pos += dur
    return x / (np.std(x) + 1e-9)


def babble(n, rng, pool):
    x = np.zeros(n)
    for _ in range(rng.integers(3, 7)):
        c = pool[rng.integers(len(pool))]
        o = rng.integers(-len(c) // 2, n)
        a, b = max(0, o), min(n, o + len(c))
        if b > a:
            x[a:b] += c[a - o : b - o] * rng.uniform(0.3, 1.0)
    return x / (np.std(x) + 1e-9)


def noise(n, rng, pool):
    k = rng.random()
    if k < 0.35:
        return colored(n, rng, rng.choice(["white", "pink", "brown"]))
    if k < 0.6:
        return music(n, rng)
    if k < 0.9 and pool:
        return babble(n, rng, pool)
    return colored(n, rng, "pink") * 0.5 + music(n, rng) * 0.5


def reverb(x, rng):
    rt60 = rng.uniform(0.15, 0.8)
    L = int(SR * rt60)
    t = np.arange(L) / SR
    h = rng.standard_normal(L) * np.exp(-6.9 * t / rt60) * rng.uniform(0.1, 0.5)
    h[0] = 1.0
    y = fftconvolve(x, h)[: len(x)]
    return y / (np.abs(y).max() + 1e-9) * np.abs(x).max()


def mic(x, rng):
    """A laptop mic: some bass cut, some treble cut."""
    b, a = butter(2, rng.uniform(80, 300) / (SR / 2), "high")
    x = lfilter(b, a, x)
    if rng.random() < 0.5:
        b, a = butter(2, rng.uniform(3500, 7500) / (SR / 2), "low")
        x = lfilter(b, a, x)
    return x


def stretch(x, r):
    """Resample by r (r > 1 = longer, lower): speed and pitch together."""
    return resample(x, int(len(x) * r)) if abs(r - 1) > 1e-3 else x


def mix(speech, rng, pool, snr_db=None, noisy_p=0.7):
    """speech + background at snr_db (or a random SNR), then the mic and a random level. Same length."""
    x = speech.astype(np.float64)
    if rng.random() < 0.5:
        x = reverb(x, rng)
    if snr_db is not None or rng.random() < noisy_p:
        snr = snr_db if snr_db is not None else rng.uniform(0, 25)
        nz = noise(len(x), rng, pool)
        ps = np.mean(x[np.abs(x) > 0.02 * np.abs(x).max()] ** 2) if np.any(x) else 1e-4
        x = x + nz * np.sqrt(ps / 10 ** (snr / 10))
    else:
        x = x + colored(len(x), rng, "pink") * 10 ** (rng.uniform(-80, -55) / 20)  # a quiet room is never digital zero
    x = mic(x, rng)
    peak = np.abs(x).max() + 1e-9
    return (x / peak * 10 ** (rng.uniform(-30, -1) / 20)).astype(np.float32)
