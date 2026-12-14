"""Gabor-bank V1 model: Python twin of v1.js (same kernels and normalisation).

Quadrature Gabor pairs -> complex-cell energy -> divisive normalisation.
Use it to compare the toy model with real recordings (see data/allen_loader.py).
"""
import numpy as np
from scipy.signal import fftconvolve

DEG_PER_PX = 100 / 80          # model assumes an 80 px grid spanning 100 deg
WAVELENGTHS = (12, 6, 4)       # px -> 0.067 / 0.133 / 0.2 cycles/deg
SIGMA = 0.02


def gabor_pair(phi_deg, wavelength):
    """Even/odd Gabor kernels; phi_deg is the bar orientation (0 = horizontal)."""
    rad = int(np.ceil(1.25 * wavelength)) + 1
    y, x = np.mgrid[-rad:rad + 1, -rad:rad + 1].astype(float)
    phi = np.deg2rad(phi_deg)
    u = x * np.cos(phi) + y * np.sin(phi)
    v = -x * np.sin(phi) + y * np.cos(phi)
    env = np.exp(-u**2 / (2 * (0.6 * wavelength) ** 2) - v**2 / (2 * (0.45 * wavelength) ** 2))
    even = env * np.cos(2 * np.pi * v / wavelength)
    odd = env * np.sin(2 * np.pi * v / wavelength)
    even -= env * even.sum() / env.sum()          # zero DC
    return even / np.linalg.norm(even), odd / np.linalg.norm(odd)


def v1_responses(image, n_ori=8, normalise=True):
    """image: 2-D float array in [0, 1]. Returns array (n_sf, n_ori, H, W) of model rates."""
    energy = np.empty((len(WAVELENGTHS), n_ori) + image.shape)
    for s, lam in enumerate(WAVELENGTHS):
        for o in range(n_ori):
            ev, od = gabor_pair(o * 180 / n_ori, lam)
            e = fftconvolve(image, ev[::-1, ::-1], mode="same")
            d = fftconvolve(image, od[::-1, ::-1], mode="same")
            energy[s, o] = np.hypot(e, d)
    if not normalise:
        return energy * 3
    pool = energy.mean(axis=(0, 1))
    return energy / (SIGMA + pool) / 4
