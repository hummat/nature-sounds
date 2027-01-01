# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy"]
# ///
"""Measure single animal calls: how pitch and loudness move, and how strong the overtones are.

uv run measure_calls.py <directory for the downloads> [animals]   updates "calls" in model.json

The page rebuilds the calls from these numbers alone, with new variations every time. Whatever goes into model.json
of the birds in BIRDS comes from recordings under CC0 or CC BY.
"""

import json
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np
from scipy.ndimage import median_filter
from scipy.signal import find_peaks

POINTS = 16
# recording, lowest and highest pitch, shortest and longest call in seconds, how many calls, overtones, part of the recording, dB from the peak to the ends of a call
SOURCES = {
    "toad": ("acclivity/13543", 900, 1500, 0.05, 0.4, 6, 2, (0, 60), 18),
}
RATE, HOP, SIZE = 16000, 80, 1024
# Whales sing many kinds of calls, often close to other sounds, so each was picked by eye from the spectrogram: recording,
# from and to in seconds, lowest and highest pitch, window (short for fast calls).
WHALE_POINTS, WHALE_OVERTONES = 24, 12
WHALES: dict[str, list[tuple[str, float, float, int, int, int]]] = {
    "grunt": [
        ("listeningtowhales/325289", 4.25, 4.7, 50, 120, 1024),
        ("listeningtowhales/325289", 7.6, 8.15, 60, 130, 1024),
        ("listeningtowhales/325289", 20.6, 21.05, 50, 110, 1024),
        ("listeningtowhales/322000", 72.28, 72.75, 80, 135, 1024),
    ],
    "moan": [
        ("MBARI_MARS/448984", 182.9, 183.95, 170, 270, 2048),
        ("MBARI_MARS/448984", 162.7, 163.3, 170, 290, 2048),
        ("listeningtowhales/325289", 33.19, 33.85, 110, 420, 1024),
        ("listeningtowhales/325289", 4.72, 5.45, 110, 420, 1024),
    ],
    "whoop": [
        ("MBARI_MARS/448984", 136.45, 137.35, 90, 450, 1024),
        ("listeningtowhales/322000", 16.4, 16.98, 90, 450, 1024),
        ("listeningtowhales/325289", 11.8, 12.55, 110, 420, 1024),
        ("MBARI_MARS/448984", 335.95, 336.25, 170, 420, 1024),
    ],
    "glide": [
        ("listeningtowhales/322000", 106.7, 109.25, 300, 600, 2048),
        ("listeningtowhales/322000", 31.1, 33.4, 320, 600, 2048),
        ("listeningtowhales/321386", 79.2, 81.7, 330, 620, 2048),
        ("listeningtowhales/321497", 289.9, 291.3, 190, 450, 2048),
    ],
    "cry": [
        ("listeningtowhales/324386", 372.95, 373.9, 220, 500, 1024),
        ("listeningtowhales/324386", 461.45, 462.35, 220, 950, 1024),
        ("listeningtowhales/324386", 520.8, 522.73, 230, 650, 1024),
        ("listeningtowhales/326532", 159.45, 160.3, 450, 800, 1024),
    ],
}
# One more kind: wails, long held tones with a quick rise and a fall, picked automatically like the calls in SOURCES.
WAILS = ("listeningtowhales/321497", 90, 900, 0.5, 4.0, 14, WHALE_OVERTONES, (120, 277), 18)


# Birds are measured in phrases: the notes between two moments, each with its own curves. A new bird needs a line here
# (lowest and highest pitch, window in samples, how many harmonics help to find the pitch, the shortest note in seconds
# that counts) and its phrases as (iNaturalist sound or Freesound "user/number", file type, from, to). All under CC0 or CC BY.
BIRD_RATE, BIRD_HOP, BIRD_POINTS = 32000, 48, 10
# These glide and warble, or swell over a whole song: every note is kept, also the faint ones, with a point every 1/80 s.
WHOLE, DENSE = {"curlew", "oriole"}, 80
# These keep every note as it was sung, since a trill of one measured syllable would sound like a machine. Their phrases
# are cut at short silences into motifs, which the page can put together anew.
EVERY, SILENCE = {"blackbirds", "nightingale", "robin", "wren", "skylark", "blackcap"}, 0.08
# A blackcap's notes run into one another and sweep far and fast: they are traced from peak to peak of short windows,
# without the smoothing that loses the steep parts.
LEGATO = {"blackcap"}
BIRDS: dict[str, tuple[tuple[int, int, int, int, float], list[tuple[int | str, str, float, float]]]] = {
    # one teaching "tea-cher" each
    "greattit": ((2500, 8000, 256, 1, 0.03), [
        (1037758, "mp3", 0.36, 0.77), (72902, "wav", 19.84, 20.22), (1807123, "wav", 41.37, 41.57), (1303259, "wav", 10.62, 11.07),
        (1303259, "wav", 17.67, 18.1), (1861119, "wav", 9.2, 9.5),
    ]),
    # one whole song each
    "chaffinch": ((1800, 8500, 256, 1, 0.02), [
        (1081674, "mp3", 12.8, 15.0), (501078, "m4a", 45.3, 48.5), (1081674, "mp3", 25.5, 28.6), (1822263, "m4a", 3.0, 5.1),
        (60710, "mp3", 1.0, 3.5), (1460177, "wav", 8.6, 10.7),
    ]),
    # one whole motif each, which the bird then repeats; the last nine are of the high, harsh twitter
    "thrush": ((1400, 9000, 256, 2, 0.03), [
        (106908, "wav", 0.6, 0.95), (106908, "wav", 2.7, 3.05), (106908, "wav", 7.03, 7.2), (106908, "wav", 10.55, 10.9),
        (106908, "wav", 12.64, 13.1), (927661, "wav", 26.6, 27.2), (927661, "wav", 28.02, 28.6), (927661, "wav", 29.55, 30.32),
        (927661, "wav", 30.45, 31.05), (927661, "wav", 32.35, 32.9), (976904, "wav", 0.54, 1.15), (265259, "m4a", 12.1, 12.42),
        (854841, "mp3", 9.33, 10.15), (854841, "mp3", 10.47, 10.99), (854841, "mp3", 14.24, 14.65), (1717560, "wav", 0.55, 1.45),
        (1717560, "wav", 6.45, 7.5), (854841, "mp3", 3.3, 4.0), (854841, "mp3", 5.75, 6.4), (854841, "mp3", 17.35, 18.1),
        (854841, "mp3", 21.0, 21.8), (927661, "wav", 35.1, 36.05), (265259, "m4a", 5.3, 6.35), (265259, "m4a", 7.35, 7.95),
        (265259, "m4a", 9.75, 10.55), (265259, "m4a", 14.65, 15.1),
    ]),
    # one whole song each, the fluted motifs and the twitter at their end; Freesound ones by Kinoton, reinsamba and
    # richwise, the last six by damiano_oldoni
    "blackbirds": ((1200, 8000, 256, 1, 0.012), [
        ("Kinoton/393517", "mp3", 195.75, 198.3), ("Kinoton/393517", "mp3", 202.1, 204.8), ("Kinoton/393517", "mp3", 218.9, 221.8),
        ("Kinoton/393517", "mp3", 225.45, 227.05), ("Kinoton/393517", "mp3", 240.25, 242.2), ("Kinoton/393517", "mp3", 247.85, 250.0),
        ("Kinoton/393517", "mp3", 290.55, 293.2), ("Kinoton/393517", "mp3", 302.3, 303.7), ("Kinoton/393517", "mp3", 313.3, 315.8),
        ("reinsamba/98741", "mp3", 1.5, 3.6), ("reinsamba/98741", "mp3", 11.1, 13.8), ("reinsamba/98741", "mp3", 31.55, 33.75),
        ("reinsamba/98741", "mp3", 39.25, 41.9), ("reinsamba/98741", "mp3", 66.65, 68.95), ("reinsamba/98741", "mp3", 86.7, 89.7),
        ("richwise/811988", "mp3", 4.6, 8.2), ("richwise/811988", "mp3", 33.1, 35.7), ("richwise/811988", "mp3", 46.8, 49.1),
        (127044, "m4a", 0.6, 4.6), (127044, "m4a", 7.35, 9.9), (127044, "m4a", 17.2, 19.4), (127044, "m4a", 23.4, 26.1),
        (127044, "m4a", 26.8, 29.2), (127044, "m4a", 36.6, 38.6),
    ]),
    # stretches of song, of which the single notes are used
    "chiffchaff": ((2500, 8500, 256, 1, 0.04), [(72900, "wav", 0.0, 3.0), (934687, "wav", 1.0, 3.7), (195250, "m4a", 19.45, 22.5)]),
    # one whole fluting phrase each
    "oriole": ((800, 3000, 512, 2, 0.03), [
        (440760, "wav", 6.1, 7.35), (440760, "wav", 12.3, 13.8), (440760, "wav", 0.0, 1.1), (485567, "wav", 14.4, 15.5),
        (104845, "wav", 5.6, 6.9), (104845, "wav", 9.9, 11.2),
    ]),
    "swift": ((3000, 8000, 256, 2, 0.15), [(739862, "m4a", 10.6, 12.5), (419335, "mp3", 0.1, 2.8), (742491, "m4a", 4.4, 6.1), (1882412, "wav", 6.0, 8.0)]),
    # one "hoop-hoop-hoop" each; a short window, since a hoop lasts a tenth of a second
    "hoopoe": ((450, 750, 1024, 1, 0.05), [
        (1492127, "m4a", 0.7, 1.3), (1492127, "m4a", 2.8, 3.4), (1492127, "m4a", 5.1, 5.73), (452362, "wav", 3.05, 3.55),
        (452362, "wav", 4.95, 5.5), (452362, "wav", 7.28, 7.8), (452362, "wav", 9.35, 9.87), (1989587, "wav", 2.48, 3.07),
        (1989587, "wav", 4.3, 4.9), (1989587, "wav", 6.25, 6.83), (1989587, "wav", 8.18, 8.78), (395762, "wav", 2.45, 3.15),
        (1461216, "mp3", 1.56, 1.95), (1461216, "mp3", 3.14, 3.55),
    ]),
    # the trumpeting part of single calls; the first three are loud and close, with all their overtones
    "crane": ((600, 1600, 1024, 5, 0.15), [
        (1839463, "mp3", 2.2, 2.55), (1839463, "mp3", 3.2, 3.7), (1839463, "mp3", 4.3, 4.75),
        (1839463, "mp3", 5.93, 8.09), (2218141, "wav", 3.08, 5.89),
    ]),
    # one whole song each: slow rising whistles that speed up into the bubbling trill, which swells and dies away
    "curlew": ((900, 2500, 512, 2, 0.05), [(189333, "mp3", 1.4, 11.8), (1698326, "wav", 0.5, 11.0)]),
    # one whole song each; the series of whistles that grow louder, the low "jug jug" and the fast rattles are among them
    "nightingale": ((900, 9000, 256, 1, 0.012), [
        (724113, "m4a", 3.44, 5.49), (724113, "m4a", 9.52, 10.83), (724113, "m4a", 12.28, 14.21), (724113, "m4a", 16.14, 17.96),
        (724113, "m4a", 22.41, 24.41), (724113, "m4a", 32.86, 36.4), (724113, "m4a", 41.27, 42.78), (724113, "m4a", 47.47, 50.61),
        (724113, "m4a", 60.02, 62.05), (724113, "m4a", 63.33, 64.82), (1378870, "wav", 4.29, 5.79), (1378870, "wav", 16.69, 19.19),
        (1378870, "wav", 22.31, 23.8), (1378870, "wav", 33.53, 36.72), (1378870, "wav", 53.25, 55.67), (1378870, "wav", 58.07, 60.17),
        (1378870, "wav", 61.84, 64.21), (1378870, "wav", 65.97, 69.14), (1378870, "wav", 77.01, 79.46), (1378870, "wav", 81.24, 84.48),
        (1378870, "wav", 99.18, 101.24), (1378870, "wav", 102.73, 104.95), (1378870, "wav", 107.49, 108.75), (1378870, "wav", 115.0, 117.05),
        (1380514, "wav", 2.92, 4.71), (1380514, "wav", 17.65, 20.21), (1380514, "wav", 23.08, 25.0), (653248, "m4a", 0.28, 2.41),
        (653248, "m4a", 24.36, 26.09),
    ]),
    # one whole phrase each
    "robin": ((1800, 10000, 128, 1, 0.008), [
        (1771172, "wav", 1.81, 3.09), (1771172, "wav", 7.25, 9.0), (1771172, "wav", 18.62, 20.92), (1771172, "wav", 25.89, 27.76),
        (1771172, "wav", 30.87, 32.54), (1771172, "wav", 37.04, 39.65), (1771172, "wav", 49.42, 52.13), (1771172, "wav", 57.11, 61.05),
        (1771172, "wav", 65.5, 68.72), (1771172, "wav", 73.0, 75.37), (1771172, "wav", 91.83, 94.57), (1771172, "wav", 104.69, 108.03),
        (1731822, "wav", 1.79, 3.16), (1731822, "wav", 6.78, 10.1), (1731822, "wav", 15.23, 18.33), (1731822, "wav", 23.59, 26.23),
        (1731822, "wav", 30.55, 32.93), (1731822, "wav", 36.48, 39.07), (1731822, "wav", 48.43, 51.42), (1731822, "wav", 61.67, 64.53),
        (1731822, "wav", 74.32, 77.94), (1722280, "wav", 6.43, 9.35), (1722280, "wav", 12.01, 15.15), (1722280, "wav", 26.76, 29.61),
        (375771, "m4a", 0.0, 2.43), (375771, "m4a", 7.84, 10.1), (375771, "m4a", 16.28, 18.79), (375771, "m4a", 25.81, 27.98),
        (1854675, "m4a", 0.25, 3.83), (1854675, "m4a", 9.21, 11.52),
    ]),
    # one whole song each
    "wren": ((1800, 10000, 128, 1, 0.005), [
        (459748, "m4a", 1.54, 6.3), (459748, "m4a", 27.22, 32.02), (411110, "m4a", 2.59, 7.35), (1878624, "m4a", 0.0, 4.69),
        (1878624, "m4a", 9.37, 13.37), (183455, "m4a", 0.65, 4.97), (183455, "m4a", 8.11, 11.8), (1018793, "wav", 7.55, 12.19),
        (1018793, "wav", 16.23, 20.12), (1018793, "wav", 33.09, 37.35), (1823569, "wav", 2.56, 7.3), (459748, "m4a", 39.45, 44.25),
    ]),
    # about two seconds of the unbroken song each
    "skylark": ((1800, 8500, 256, 1, 0.008), [
        (267729, "m4a", 0.3, 2.1), (267729, "m4a", 2.1, 4.15), (267729, "m4a", 4.15, 6.09), (267729, "m4a", 7.82, 9.89),
        (965296, "m4a", 2.0, 3.99), (965296, "m4a", 3.99, 5.84), (965296, "m4a", 5.84, 7.94), (965296, "m4a", 7.94, 10.17),
        (965296, "m4a", 10.17, 12.01), (1496154, "wav", 0.2, 1.98), (1496154, "wav", 1.98, 4.42), (1496154, "wav", 4.42, 6.41),
        (1496154, "wav", 6.41, 8.51), (1496154, "wav", 18.0, 19.82), (1496154, "wav", 21.64, 23.53), (1496154, "wav", 25.57, 27.63),
        (1516339, "wav", 10.0, 12.41), (1516339, "wav", 12.41, 14.5), (1516339, "wav", 14.5, 16.79), (1516339, "wav", 18.88, 20.96),
        (1516339, "wav", 22.86, 24.82), (1516339, "wav", 27.08, 29.15), (1516339, "wav", 32.91, 35.2), (1516339, "wav", 36.98, 39.43),
    ]),
    # one whole song each, from the quiet chatter it starts with to the last fluted note
    "blackcap": ((1600, 8500, 256, 1, 0.012), [
        (625669, "m4a", 0.65, 3.2), (625669, "m4a", 9.6, 13.45), (207410, "mp3", 2.35, 6.8), (207410, "mp3", 11.9, 16.1),
        (731899, "wav", 1.8, 6.1), (1886157, "m4a", 2.4, 6.45), (190795, "wav", 0.65, 3.15), (204564, "wav", 0.1, 2.55),
    ]),
}


# Moans of grey seals, each picked by eye from the spectrogram: (recording, from, to in seconds, lowest and highest pitch).
# A Freesound recording is "user/number", an iNaturalist sound ("number", "type"). All CC0 or CC BY. Red deer are learned
# from recordings by measure_traces.py.
Source = str | tuple[int, str]
MOANS: list[tuple[Source, float, float, int, int]] = [
    ("naturenotesuk/740052", 0.3, 3.2, 300, 800),
    ("naturenotesuk/740052", 7.4, 8.65, 300, 800),
    ("naturenotesuk/740052", 9.1, 11.3, 300, 800),
    ("naturenotesuk/740052", 16.6, 17.8, 300, 800),
    ("naturenotesuk/740052", 23.2, 26.1, 300, 650),
    ((1285833, "mp3"), 2.35, 4.2, 300, 750),
    ((2151576, "m4a"), 14.6, 17.5, 300, 650),
    ("Sandy-Ogilvie/862151", 2.15, 5.05, 300, 650),
    ("Sandy-Ogilvie/862151", 67.35, 69.45, 300, 650),
    ("Sandy-Ogilvie/862151", 77.6, 79.8, 300, 700),
    ("Sandy-Ogilvie/862151", 154.5, 157.9, 300, 650),
    ("Sandy-Ogilvie/862151", 195.6, 198.8, 300, 650),
    ((2112017, "wav"), 4.7, 6.0, 300, 600),
]


# Calls of birds whose notes were picked by eye: lowest and highest pitch, window in samples, overtones, and for each
# phrase its recording and the notes from and to in seconds. All under CC0 or CC BY. Of the kinds in PHRASED the phrases
# are kept whole, with the time and loudness of each note; of the others every note is a call of its own.
PICKED: dict[str, tuple[int, int, int, int, list[tuple[Source, list[tuple[float, float]]]]]] = {
    # five coos each, of two birds
    "pigeon": (330, 650, 1024, 3, [
        ("Garuda1982/556323", [(1.69, 2.30), (2.33, 2.72), (2.96, 3.24), (3.30, 3.69), (3.96, 4.18)]),
        ("Garuda1982/556323", [(4.37, 5.08), (5.20, 5.53), (5.80, 6.10), (6.13, 6.59), (6.88, 7.11)]),
        ("naturenotesuk/816581", [(84.61, 85.15), (85.24, 85.64), (85.93, 86.24), (86.29, 86.67), (86.93, 87.21)]),
        ("naturenotesuk/816581", [(129.04, 129.58), (129.68, 130.05), (130.35, 130.63), (130.71, 131.07), (131.31, 131.59)]),
    ]),
    # croaks of three ravens: the fundamental is near 530 Hz, twice that is the strongest
    "raven": (450, 650, 512, 8, [
        ("Raveler1/170654", [(1.13, 1.38), (1.90, 2.18), (2.93, 3.21), (4.10, 4.38)]),
        ("filmmt/219599", [(3.49, 3.73), (4.03, 4.28), (14.70, 14.93), (19.37, 19.60)]),
        ((1337227, "wav"), [(2.26, 2.55), (2.60, 2.95), (2.98, 3.33)]),
    ]),
    # single cries of herring gulls
    "gull": (1000, 1800, 512, 4, [
        ((2188480, "wav"), [(0.97, 1.33), (7.34, 7.65)]),
        ((872724, "wav"), [(0.50, 0.72), (1.56, 1.82), (3.66, 3.93)]),
        ("Sandy-Ogilvie/818829", [(8.66, 9.02), (9.53, 9.85)]),
        ("Sandy-Ogilvie/818829", [(22.58, 22.90), (43.06, 43.33)]),
    ]),
    # their long call, a series of short notes; of two gulls
    "longcall": (900, 1800, 512, 4, [
        ("Canardo55/538016", [(8.93, 9.13), (9.26, 9.46), (9.59, 9.78), (9.91, 10.10), (10.23, 10.41), (10.54, 10.72), (10.86, 11.04), (11.18, 11.36), (11.50, 11.69), (11.86, 12.06), (12.32, 12.52)]),
        ((108724, "wav"), [(0.02, 0.16), (0.30, 0.49), (0.64, 0.82), (0.99, 1.17), (1.33, 1.51), (1.67, 1.85), (2.01, 2.20), (2.35, 2.54), (2.70, 2.89), (3.05, 3.24), (3.42, 3.60), (3.77, 3.96), (4.15, 4.34), (4.59, 4.78)]),
    ]),
    # the "ke-wick" of tawny owls, mostly a female's call
    "kewick": (650, 1400, 512, 4, [
        ((1221243, "wav"), [(13.46, 13.62), (13.89, 14.11)]),
        ((1221243, "wav"), [(19.58, 19.78), (20.10, 20.31)]),
        ((1221243, "wav"), [(25.30, 25.45), (25.80, 26.01)]),
        ((1221243, "wav"), [(29.31, 29.49), (29.83, 30.07)]),
        ("Sparrer/59517", [(1.06, 1.38), (1.64, 2.03)]),
    ]),
    # the "unk" of fire-bellied toads, single calls of one animal each, from recordings with little else in them
    "bellied": (350, 700, 1024, 3, [
        ((676784, "wav"), [(0.47, 0.76), (1.75, 2.04), (2.71, 3.00), (4.75, 5.04)]),
        ((649731, "m4a"), [(1.65, 1.96), (5.78, 6.09), (9.94, 10.24)]),
        ((1497169, "wav"), [(5.46, 5.77), (8.39, 8.71), (10.07, 10.38)]),
        ((646691, "wav"), [(1.38, 1.67), (6.31, 6.60), (12.17, 12.48)]),
        ((1473494, "mp3"), [(5.95, 6.33)]),
    ]),
    # the three coos of collared doves, of four birds; a phrase with another bird's coo across it is left out
    "dove": (380, 750, 1024, 3, [
        ((212177, "m4a"), [(1.19, 1.46), (1.55, 1.93), (2.17, 2.36)]),
        ((212177, "m4a"), [(2.66, 2.93), (2.99, 3.42), (3.64, 3.80)]),
        ((212177, "m4a"), [(4.12, 4.42), (4.46, 4.86), (5.09, 5.30)]),
        ((212177, "m4a"), [(12.72, 13.00), (13.05, 13.45), (13.66, 13.85)]),
        ((1824244, "m4a"), [(1.90, 2.09), (2.12, 2.72), (2.94, 3.12)]),
        ((1824244, "m4a"), [(6.28, 6.46), (6.52, 7.12), (7.32, 7.50)]),
        ((1824244, "m4a"), [(15.00, 15.16), (15.21, 15.80), (16.03, 16.21)]),
        ((1369964, "wav"), [(17.03, 17.22), (17.30, 17.75), (18.07, 18.30)]),
        ((2008387, "wav"), [(5.10, 5.37), (5.40, 5.92), (6.14, 6.45)]),
    ]),
    # booms of bitterns, each with the pumping breath in before it (the higher, fainter first note) where one is heard
    "bittern": (100, 240, 1024, 4, [
        ((1816536, "wav"), [(2.15, 2.52), (2.58, 3.14)]),
        ((1816536, "wav"), [(4.35, 4.70), (4.78, 5.40)]),
        ((244352, "mp3"), [(0.97, 1.25), (1.40, 1.85)]),
        ((244352, "mp3"), [(3.14, 3.37), (3.56, 3.98)]),
        ((244352, "mp3"), [(5.77, 6.17)]),
        ((918604, "wav"), [(2.95, 3.12), (3.14, 3.42)]),
        ((918604, "wav"), [(5.25, 5.40), (5.42, 5.73)]),
        ((918604, "wav"), [(7.31, 7.72)]),
        ((918604, "wav"), [(9.54, 9.94)]),
        ((913952, "m4a"), [(1.18, 1.57)]),
        ((913952, "m4a"), [(3.33, 3.79)]),
        ((1041248, "mp3"), [(1.51, 2.12)]),
        ((1041248, "mp3"), [(3.91, 4.45)]),
    ]),
    # the "oo-hu" of male eagle owls, one note each
    "eagleowl": (250, 550, 1024, 3, [
        ((161653, "mp3"), [(9.86, 10.90)]),
        ((161653, "mp3"), [(17.30, 18.40)]),
        ((161653, "mp3"), [(24.05, 25.10)]),
        ((161653, "mp3"), [(33.93, 34.95)]),
        ((160258, "mp3"), [(15.15, 15.60)]),
        ((160258, "mp3"), [(30.74, 31.20)]),
        ((1308245, "mp3"), [(10.40, 10.85)]),
        ((1308245, "mp3"), [(32.65, 33.10)]),
        ((2196577, "wav"), [(8.40, 8.90)]),
        ((1751650, "wav"), [(0.95, 1.70)]),
    ]),
    # the higher answer of females
    "eagleowlher": (380, 650, 1024, 3, [
        ((2196577, "wav"), [(9.14, 9.72)]),
        ((2196577, "wav"), [(10.69, 11.15)]),
        ((2196577, "wav"), [(12.65, 13.18)]),
        ((2196577, "wav"), [(14.93, 15.55)]),
        ((1751650, "wav"), [(9.69, 10.55)]),
    ]),
}
PHRASED = {"pigeon", "longcall", "kewick", "dove", "bittern"}
# The "hu" of an eagle owl trails off far below its peak, so these are followed further than 18 dB down.
DEPTHS = {"eagleowl": 28}

# Calls of jackdaws, each picked by eye from the spectrogram. The strongest line, which is followed, is the second harmonic
# of the voice. (iNaturalist sound, file type, from, to), all under CC0 or CC BY.
JACKDAWS: list[tuple[int, str, list[tuple[float, float]]]] = [
    (1724925, "wav", [(1.31, 1.50), (3.76, 3.94), (4.86, 5.04), (6.50, 6.66), (6.81, 7.02), (7.09, 7.24),
                      (7.74, 7.90), (8.60, 8.76), (8.90, 9.06), (9.11, 9.27), (10.75, 10.92), (14.45, 14.62),
                      (16.30, 16.48), (17.64, 17.82), (12.47, 12.63), (12.74, 12.92), (6.10, 6.26)]),
    (1724923, "wav", [(1.47, 1.68), (2.86, 3.02), (3.11, 3.28)]),
    (1734330, "wav", [(21.31, 21.44), (21.47, 21.65)]),
    (1723531, "wav", [(1.43, 1.62), (1.70, 1.88), (3.32, 3.49), (3.60, 3.78), (5.26, 5.43), (4.66, 4.82), (4.95, 5.10)]),
    (590891, "mp3", [(7.57, 7.74), (8.98, 9.14), (12.66, 12.84)]),
    (1771167, "wav", [(1.64, 1.83)]),
    (1908808, "wav", [(5.57, 5.67), (5.66, 5.77), (7.04, 7.22)]),
]
# Chirps of house sparrows, picked the same way. A chirp is a set of lines, at most CHIRP_LINES at a time, each with its
# own course; they are not harmonics of one another.
SPARROWS: list[tuple[int, str, list[tuple[float, float]]]] = [
    (713165, "m4a", [(0.24, 0.45), (0.50, 0.73), (1.14, 1.34), (1.36, 1.57), (1.92, 2.14), (2.70, 2.91), (2.94, 3.13),
                     (3.59, 3.80), (3.82, 4.02), (5.03, 5.22), (5.50, 5.71), (5.73, 5.94), (5.99, 6.19)]),
    (185002, "wav", [(0.0, 0.21), (0.95, 1.18), (1.86, 2.08), (2.70, 2.93), (3.28, 3.50)]),
    (1785923, "wav", [(1.26, 1.50), (2.00, 2.21), (3.40, 3.62), (5.09, 5.26), (5.27, 5.46), (5.48, 5.72)]),
    (1105789, "wav", [(0.02, 0.14), (0.14, 0.29), (0.89, 1.05), (1.73, 1.91), (3.73, 3.97), (5.75, 5.91), (7.24, 7.42), (8.19, 8.38)]),
    (2201319, "m4a", [(0.38, 0.66), (1.44, 1.69), (2.54, 2.78), (3.72, 3.95), (6.54, 6.76), (7.63, 7.86), (8.77, 8.98)]),
]
CHIRP_LINES = 3


def around_call(folder: pathlib.Path, number: int, ending: str, start: float, end: float) -> tuple[np.ndarray, int, int]:
    """The sound with three seconds on both sides of a call, and where the call starts and ends in it."""
    early = max(0.0, start - 3)
    command = ["ffmpeg", "-v", "error", "-ss", str(early), "-t", str(end + 3 - early), "-i", str(download(folder, number, ending))]
    raw = subprocess.run([*command, "-ac", "1", "-ar", str(BIRD_RATE), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(raw.stdout, np.float32), round((start - early) * BIRD_RATE), round((end - early) * BIRD_RATE)


def jackdaw(folder: pathlib.Path, number: int, ending: str, start: float, end: float) -> dict | None:
    """The one call between `start` and `end`, with a point every 3 ms; None if too little of it can be told apart."""
    found = notes(*around_call(folder, number, ending, start, end), 800, 1900, 512, 3, 0.03, dense=330, share=0.004, under=2)
    if not found:
        return None
    call = max(found, key=lambda note: note["loud"] + 20 * note["seconds"])
    pitch, level = np.array(call["pitch"], float), call["level"]
    # where the pitch leaps, another bird or an echo has taken over
    leaps = np.flatnonzero(np.abs(np.diff(np.log2(pitch))) > 0.12) + 1
    peak = int(np.argmax(level))
    a, b = max([0, *leaps[leaps <= peak]]), min([len(pitch), *leaps[leaps > peak]])
    seconds = round(float(call["seconds"] * (b - a) / len(pitch)), 3)
    if seconds < 0.035:
        return None
    wide = np.pad(pitch[a:b], 1, "edge")
    return {"seconds": seconds, "pitch": [round(float(v)) for v in np.convolve(wide, np.ones(3) / 3, "valid")], "level": level[a:b], "overtones": call["overtones"]}


def chirp(folder: pathlib.Path, number: int, ending: str, start: float, end: float) -> dict:
    """The chirp between `start` and `end` as its partials: every 1.5 ms the strongest peaks of the spectrum, at most
    CHIRP_LINES and 400 Hz apart, joined into lines from one frame to the next. Each line has its own start, its pitch and
    its loudness under the chirp's peak."""
    sound, first, last = around_call(folder, number, ending, start, end)
    size, hop = 256, BIRD_HOP
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::hop]
    power = np.abs(np.fft.rfft(frames * np.hanning(size).astype(np.float32), 8 * size)) ** 2 / size**2
    power = np.maximum(power - 2 * np.percentile(power, 20, axis=0), 1e-14)[first // hop : last // hop]
    width = BIRD_RATE / (8 * size)
    low, high = int(1800 / width), int(8000 / width)
    top = np.percentile(power[:, low:high].max(1), 98)
    step, apart = hop / BIRD_RATE, int(400 / width)
    lines: list[list[tuple[int, float, float]]] = []  # of (frame, Hz, dB under the top)
    for i, row in enumerate(power):
        inner = row[low:high].copy()
        peaks = []
        while len(peaks) < CHIRP_LINES:
            k = int(inner.argmax())
            db = 10 * np.log10(inner[k] / top + 1e-9)
            if db < -20:
                break
            peaks.append(((low + k) * width, min(0.0, float(db))))
            inner[max(0, k - apart) : k + apart] = 0
        for hz, db in peaks:
            open_ = [line for line in lines if 0 < i - line[-1][0] <= 3 and abs(line[-1][1] - hz) < 500]
            if open_:
                min(open_, key=lambda line: abs(line[-1][1] - hz)).append((i, hz, db))
            else:
                lines.append([(i, hz, db)])
    # short or faint pieces are noise
    lines = [line for line in lines if (line[-1][0] - line[0][0]) * step >= 0.01 and max(db for _, _, db in line) > -16]
    begin = min(line[0][0] for line in lines)
    parts = []
    for line in lines:
        at, hz, db = np.array(line).T
        seconds = (at[-1] - at[0]) * step
        x = np.linspace(at[0], at[-1], max(5, round(seconds / 0.004)))
        parts.append({"at": round(float((at[0] - begin) * step), 3), "seconds": round(float(seconds), 3),
                      "pitch": [round(float(v)) for v in np.interp(x, at, median_filter(hz, 3))], "level": [round(float(v)) for v in np.interp(x, at, db)]})
    return {"seconds": round(float((max(line[-1][0] for line in lines) - begin) * step), 3), "kind": number, "lines": parts}


def smooth_coo(pitch: list) -> list:
    """The course of a coo without the steps the tracing makes: a first point or two off the line are moved onto it, and
    each point is the mean of the five around it."""
    pitch = list(pitch)
    for i in range(3, -1, -1):
        if abs(pitch[i] / pitch[i + 1] - 1) > 0.04:
            pitch[i] = pitch[i + 1]
    return [round(float(v)) for v in np.convolve(np.pad(pitch, 2, "edge"), np.ones(5) / 5, "valid")]


def phrased(folder: pathlib.Path, source: Source, spans: list[tuple[float, float]], low: int, high: int, size: int, overtones: int, depth: int = 18) -> list[dict]:
    """The notes of one phrase, each down to `depth` dB under its peak: when it starts, how loud it is and its curves."""
    early = max(0.0, spans[0][0] - 2)
    pitch, tone = trace(audio(folder, source, (early, spans[-1][1] + 2)), low, high, overtones, size)
    loud = loudness(tone)
    found = []
    for start, end in spans:
        first, last = (round((t - early) * RATE / HOP) for t in (start, end))
        inside = loud[first:last]
        on = first + np.flatnonzero(inside > inside.max() - depth)
        call = curves(pitch, tone, loud, int(on[0]), int(on[-1]), WHALE_POINTS)
        call = {"at": on[0] * HOP / RATE, **call, "pitch": steady(call["pitch"]), "overtones": audible(call["overtones"]), "loud": float(inside.max())}
        found.append(call)
    begin, top = found[0]["at"], max(c["loud"] for c in found)
    return [c | {"at": round(float(c["at"] - begin), 3), "loud": round(c["loud"] - top)} for c in found]


# Flight calls of greylag geese, syllable by syllable, one row for those that one goose gives in one breath. From the
# clean, near calls of four recordings.
GOOSE: list[tuple[Source, list[tuple[float, float]]]] = [
    ((213622, "mp3"), [(4.85, 5.10), (5.18, 5.35)]),
    ((213622, "mp3"), [(5.63, 5.86), (6.05, 6.21), (6.29, 6.67)]),
    ((213622, "mp3"), [(6.93, 7.12), (7.27, 7.63), (7.81, 8.02)]),
    ((213622, "mp3"), [(8.21, 8.62), (8.84, 9.18), (9.21, 9.46)]),
    ((207356, "mp3"), [(14.07, 14.18), (14.23, 14.35)]),
    ((207356, "mp3"), [(14.38, 14.67), (14.84, 15.10)]),
    ((207356, "mp3"), [(15.61, 15.71), (15.77, 15.88), (15.91, 16.20)]),
    ((207356, "mp3"), [(16.66, 16.81)]),
    ((1673243, "mp3"), [(0.27, 0.51), (0.57, 0.81)]),
    ((1673243, "mp3"), [(3.52, 3.79)]),
    ((1839424, "mp3"), [(3.87, 4.10), (4.40, 4.65)]),
    ((1839424, "mp3"), [(10.71, 11.00)]),
]


def honk(folder: pathlib.Path, source: Source, spans: list[tuple[float, float]]) -> list[dict]:
    """The syllables of a goose call with their courses: pitch and loudness every 10 ms, and every 20 ms how strong each of
    22 overtones is and how rough the voice is. The fundamental is weak, so the pitch comes from overtones 3 to 22."""
    early = max(0.0, spans[0][0] - 2)
    size, pad = 512, 4096
    sound = audio(folder, source, (early, spans[-1][1] + 2))
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::HOP]
    power = np.abs(np.fft.rfft(frames * np.hanning(size), pad)) ** 2 / size**2
    power = np.maximum(power - np.percentile(power, 20, axis=0), 1e-14)
    width = RATE / pad
    grid = np.geomspace(190, 340, 160)
    at = lambda f: power[:, np.round(f / width).astype(int)]
    score = np.sum([np.log(at(grid * k) + 1e-10) / k**0.3 for k in range(3, 23)], axis=0)
    jump = 12 * np.abs(np.subtract.outer(np.arange(160), np.arange(160)) / 160)
    best, back = score[0], []
    for row in score[1:]:
        options = best[:, None] - 4 * jump
        back.append(options.argmax(0))
        best = options.max(0) + row
    path = [int(best.argmax())]
    for step in reversed(back):
        path.append(int(step[path[-1]]))
    pitch = median_filter(grid[np.array(path[::-1])], 3)
    hz = np.arange(power.shape[1]) * width
    amp = np.stack([np.where(np.abs(hz - k * pitch[:, None]) <= 0.3 * pitch[:, None], power, 0).sum(1) for k in range(1, 23)], 1)
    rows = np.arange(len(pitch))
    peak, between = (np.mean([power[rows, np.round(pitch * (k + d) / width).astype(int)] for k in range(3, 13)], axis=0) for d in (0, 0.5))
    rough = np.clip(between / (peak + 1e-14), 0, 1)
    loud = 10 * np.log10(np.convolve(amp.sum(1), np.ones(3) / 3, "same") + 1e-13)
    found = []
    for start, end in spans:
        first, last = (round((t - early) * RATE / HOP) for t in (start, end))
        on = first + np.flatnonzero(loud[first:last] > loud[first:last].max() - 20)
        a, b = int(on[0]), int(on[-1]) + 1
        chunks = [slice(i, min(b, i + 4)) for i in range(a, b, 4)]
        parts = np.stack([amp[c].mean(0) for c in chunks])
        found.append({
            "at": a * HOP / RATE, "seconds": round((b - a) * HOP / RATE, 3), "loud": float(loud[a:b].max()),
            "pitch": [round(float(v)) for v in pitch[a:b:2]],
            "level": [round(float(v)) for v in np.maximum(-30, loud[a:b:2] - loud[a:b].max())],
            "frames": [[round(float(v)) for v in row] for row in 10 * np.log10(parts / parts.max() + 10**-4.5)],
            "rough": [round(float(rough[c].mean()), 2) for c in chunks],
        })
    begin, top = found[0]["at"], max(c["loud"] for c in found)
    return [c | {"at": round(c["at"] - begin, 3), "loud": round(c["loud"] - top)} for c in found]


# Tremolos of loons, each an unbroken tone that quivers: recording and its start and end in seconds. CC BY.
TREMOLOS: list[tuple[Source, float, float]] = [
    ((282370, "m4a"), 0.90, 1.57),
    ((282370, "m4a"), 1.90, 2.65),
    ((282370, "m4a"), 13.85, 14.60),
    ((282370, "m4a"), 14.90, 15.50),
    ((1193053, "wav"), 8.80, 9.40),
    ((1193053, "wav"), 9.82, 10.40),
    ((1193053, "wav"), 10.82, 11.50),
    ((1193053, "wav"), 12.03, 12.60),
]


def tremolo(folder: pathlib.Path, source: Source, start: float, end: float) -> dict:
    """A tremolo as its course, smoothed over one swing, and the swing apart: swings a second, semitones and dB up and down."""
    early = max(0.0, start - 2)
    pitch, tone = trace(audio(folder, source, (early, end + 2)), 1000, 2000, 3, 512)
    loud = loudness(tone)
    first, last = (round((t - early) * RATE / HOP) for t in (start, end))
    on = first + np.flatnonzero(loud[first:last] > loud[first:last].max() - 18)
    heard = slice(on[0], on[-1] + 1)
    semitones, level = 12 * np.log2(pitch[heard]), loud[heard]
    n, swing = len(semitones), round(0.1 * RATE / HOP)
    # over one swing, less towards the ends so that the hop up and the drop stay
    course, volume = (np.array([v[i - w : i + w + 1].mean() for i, w in enumerate(np.minimum(swing // 2, np.minimum(np.arange(n), np.arange(n)[::-1])))]) for v in (semitones, level))
    middle = slice(swing, n - swing)
    quiver, dips = (semitones - course)[middle], (level - volume)[middle]
    spectrum = np.abs(np.fft.rfft(quiver * np.hanning(len(quiver)), 2048))
    rates = np.fft.rfftfreq(2048, HOP / RATE)
    wanted = (rates > 6) & (rates < 16)
    points = round(n * HOP / RATE * 40)
    call = curves(pitch, tone, loud, int(on[0]), int(on[-1]), points)
    x = np.linspace(0, n - 1, points)
    return {
        "seconds": call["seconds"],
        "pitch": [round(float(v)) for v in 2 ** (np.interp(x, np.arange(n), course) / 12)],
        "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, np.arange(n), volume) - volume.max())],
        "overtones": audible(call["overtones"]),
        "rate": round(float(rates[wanted][spectrum[wanted].argmax()]), 1),
        "depth": round(float(np.sqrt(2) * quiver.std()), 2),
        "dip": round(float(np.sqrt(2) * dips.std()), 1),
    }


def steady(pitch: list[int]) -> list[int]:
    """Without the jumps at rough or faint moments: from the middle outwards, none of more than 4 semitones."""
    out = list(pitch)
    for way in (range(len(out) // 2 + 1, len(out)), range(len(out) // 2 - 1, -1, -1)):
        for i in way:
            before = out[i - way.step]
            if abs(12 * np.log2(out[i] / before)) > 4:
                out[i] = before
    return out


def heard(folder: pathlib.Path, source: Source, start: float, end: float, low: float, high: float, overtones: int) -> dict:
    """Like `picked`, also for iNaturalist and for calls close to the start of a file."""
    early = max(0.0, start - 3)
    pitch, tone = trace(audio(folder, source, (early, end + 3)), low, high, overtones, 1024)
    loud = loudness(tone)
    first = round((start - early) * RATE / HOP)
    inside = loud[first : first + round((end - start) * RATE / HOP)]
    on = first + np.flatnonzero(inside > inside.max() - 18)
    call = curves(pitch, tone, loud, int(on[0]), int(on[-1]), WHALE_POINTS)
    return {**call, "overtones": audible(call["overtones"])}


def download(folder: pathlib.Path, source: int | str, ending: str) -> pathlib.Path:
    """A Freesound recording, "user/number", as its MP3 preview, or a sound of iNaturalist, under a name that can't
    collide with a Freesound number."""
    head = {"User-Agent": "nature-sounds (https://github.com/hummat/nature-sounds)"}
    if isinstance(source, str):
        user, number = source.split("/")
        path = folder / f"{number}.mp3"
        if not path.exists():
            page = urllib.request.urlopen(urllib.request.Request(f"https://freesound.org/people/{user}/sounds/{number}/", headers=head)).read().decode("utf8", "replace")
            link = re.findall(r"https://cdn\.freesound\.org/previews/[^\"']+-hq\.mp3", page)[0]
            path.write_bytes(urllib.request.urlopen(urllib.request.Request(link, headers=head)).read())
        return path
    path = folder / f"inat{source}.{ending}"
    if not path.exists():
        url = f"https://static.inaturalist.org/sounds/{source}.{ending}"
        path.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=head)).read())
    return path


def pulses(loud: np.ndarray, pitch: np.ndarray, a: int, b: int) -> list[list[int]]:
    """The run from frame `a` to `b`, cut into the pulses of a trill, which its echo ties together: where it dips 5 dB,
    or leaps back up by more than 4 semitones at once. Those few frames of the leap are no note."""
    out, start, top, low = [], a, loud[a], a
    for i in range(a + 1, b):
        if i < start:
            continue
        if loud[i] < loud[low] or (low == start and loud[i] >= top):
            top, low = max(top, loud[i]), i
        if i - start > 8 and i + 4 < b and pitch[i + 4] > 1.25 * pitch[i - 4]:
            out.append([start, i - 2])
            start = low = i + 4
            top = loud[start]
        elif top - loud[low] > 5 and loud[i] - loud[low] > 5:
            out.append([start, low])
            start, top, low = low, loud[i], i
    return [*out, [start, b]]


def notes(sound: np.ndarray, start: int, end: int, low: int, high: int, size: int, harmonics: int, shortest: float, whole: bool = False, every: bool = False,
          dense: float = 0, share: float = 0, under: int = 1) -> list[dict]:
    """The notes between the samples `start` and `end`: runs down to 22 dB under the loudest, each with its curves.
    The sound around them shows what is always there. With `whole`, fainter ones and finer curves (see WHOLE), with
    `every` (see EVERY), the pulses of trills one by one.
    `dense` points a second instead, `share` of all the sound that the followed line must hold at least, and `under`
    which harmonic of the voice that line is: the pitch and overtones are then those of the voice, the overtones up to
    the twelfth, taken from the loud part."""
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::BIRD_HOP]
    power = np.abs(np.fft.rfft(frames * np.hanning(size).astype(np.float32), 4 * size)) ** 2 / size**2
    power = np.maximum(power - 2 * np.percentile(power, 20, axis=0), 1e-14)[start // BIRD_HOP : end // BIRD_HOP]
    width = BIRD_RATE / (4 * size)
    pitches = np.geomspace(low, high, 240)
    at = lambda f: power[:, np.minimum(np.round(f / width).astype(int), power.shape[1] - 1)]
    top = power[:, int(low * 0.9 / width) : int(min(high * 1.1, BIRD_RATE / 2) / width)].max(1)
    floor = top[:, None] * 1e-3 + 1e-13
    score = sum(np.log(at(pitches * k) + floor) / k**0.7 for k in range(1, harmonics + 1))
    score *= np.clip(top / (np.percentile(top, 95) + 1e-13), 0.05, 1)[:, None]  # quiet frames follow their neighbours
    # whole songs hop less between lines, as another bird or an echo often sounds alongside; fast sweeps need to move freely
    jump = (20 if whole else 2.5 if every else 6) * np.abs(np.subtract.outer(np.log2(pitches), np.log2(pitches)))
    best, back = score[0], np.zeros((len(score), len(pitches)), np.int16)
    for i in range(1, len(score)):
        options = best[:, None] - jump
        back[i] = options.argmax(0)
        best = options[back[i], np.arange(len(pitches))] + score[i]
    path = np.empty(len(score), int)
    path[-1] = best.argmax()
    for i in range(len(score) - 1, 0, -1):
        path[i - 1] = back[i, path[i]]
    pitch = median_filter(pitches[path], 3)
    for i, f in enumerate(pitch):  # the exact peak: a parabola through the strongest bin near the path
        a, b = int(f * 0.97 / width), int(f * 1.03 / width) + 2
        k = min(max(a + int(power[i, a:b].argmax()), 1), power.shape[1] - 2)
        left, middle, right = np.log(power[i, k - 1 : k + 2])
        bend = left - 2 * middle + right
        pitch[i] = (k + (np.clip(0.5 * (left - right) / bend, -1, 1) if bend < 0 else 0)) * width

    def around(a: int, b: int, factor: int) -> np.ndarray:
        """Power near the `factor`th harmonic, per frame from `a` to `b`."""
        bins = np.round(pitch[a:b] * factor / width).astype(int)
        span = int(1.5 * BIRD_RATE / size / width)
        rows = np.arange(a, b)
        return sum(np.where(bins + d < power.shape[1], power[rows, np.minimum(bins + d, power.shape[1] - 1)], 0) for d in range(-span, span + 1))

    tone = around(0, len(pitch), 1)
    loud = 10 * np.log10(np.convolve(tone, np.ones(3) / 3, "same") + 1e-13)
    peak = np.percentile(loud, 99)
    on = (loud > peak - (30 if whole else 22)) & (tone > (share or (0.1 if every else 0.2)) * power[:, int(300 / width) :].sum(1))
    edges = np.flatnonzero(np.diff(np.r_[0, on.astype(np.int8), 0]))
    step = BIRD_HOP / BIRD_RATE
    runs: list[list[int]] = []
    for a, b in zip(edges[::2], edges[1::2]):
        if runs and (a - runs[-1][1]) * step < 0.006:
            runs[-1][1] = b
        else:
            runs.append([a, b])
    if every:
        runs = [part for run in runs for part in pulses(loud, pitch, *run)]
    found = []
    for a, b in runs:
        if (b - a) * step < shortest or loud[a:b].max() < peak - (26 if whole else 20 if every else 15):  # clicks and echoes
            continue
        points = max(BIRD_POINTS, round((b - a) * step * DENSE)) if whole else max(6, round((b - a) * step * DENSE)) if every else BIRD_POINTS
        if dense:
            points = round((b - a) * step * dense)
        x, rows = np.linspace(a, b - 1, points), np.arange(a, b)

        # the harmonics of the voice, per frame of the note; of a voice under the line, from the loud part only
        strong = a + np.flatnonzero(loud[a:b] > loud[a:b].max() - 10)
        first, last = (int(strong[0]), int(strong[-1]) + 1) if under > 1 else (a, b)
        harmonics_of_voice = 12 if under > 1 else 8
        parts = [np.sum(around(first, last, k / under)) if pitch[first:last].mean() * k / under < BIRD_RATE / 2 else 0 for k in range(1, harmonics_of_voice + 1)]
        over = [round(float(10 * np.log10(p / max(parts) + 1e-6))) for p in parts]
        while over[-1] < -35:  # too faint to hear, and each costs the page time
            over.pop()
        found.append({
            "at": round(float(a * step), 3),
            "seconds": round(float((b - a) * step), 3),
            "pitch": [round(float(v)) for v in np.interp(x, rows, pitch[a:b]) / under],
            "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, rows, loud[a:b]) - loud[a:b].max())],
            "overtones": over[:4] if whole else over,
            "loud": round(float(loud[a:b].max() - peak)),
        })
    return found


def alike(a: dict, b: dict) -> bool:
    """Whether two notes are the same syllable."""
    apart = 12 * np.mean(np.abs(np.log2(np.array(a["pitch"]) / np.array(b["pitch"]))))
    return bool(apart < 2 and 0.6 < a["seconds"] / b["seconds"] < 1.6)


def sections(found: list[dict]) -> list[dict]:
    """A trill is one syllable, of up to three notes, `times` over, one `every` so many seconds: kept once."""
    out, i = [], 0
    while i < len(found):
        period, times = 1, 1
        for size in (1, 2, 3):
            n = 1
            while i + (n + 1) * size <= len(found) and all(alike(found[i + n * size + k], found[i + k]) for k in range(size)):
                n += 1
            if n > 1 and n * size > period * times:
                period, times = size, n
        run = found[i : i + period * times]
        middle = run[period * (times // 2) : period * (times // 2) + period]
        section = {"at": run[0]["at"], "notes": [{**note, "at": round(note["at"] - middle[0]["at"], 3)} for note in middle]}
        if times > 1:
            section |= {"times": times, "every": round((run[-period]["at"] - run[0]["at"]) / (times - 1), 3)}
        out.append(section)
        i += period * times
    return out


def motifs(found: list[dict]) -> list[dict]:
    """Every note where it was, in groups that a short silence parts. Three overtones are all one hears of such high ones."""
    groups: list[list[dict]] = []
    end = -1.0
    for note in found:
        if note["at"] - end > SILENCE:
            groups.append([])
        # short ones would click if they began and ended at full loudness
        level = [min(note["level"][0], -18), *note["level"][1:-1], min(note["level"][-1], -18)]
        groups[-1].append({**note, "level": level, "overtones": note["overtones"][:3]})
        end = max(end, note["at"] + note["seconds"])
    return [{"at": g[0]["at"], "notes": [{**note, "at": round(note["at"] - g[0]["at"], 3)} for note in g]} for g in groups]


def sweeps(sound: np.ndarray, start: int, end: int, low: int, high: int, size: int, shortest: float) -> list[dict]:
    """The notes between the samples `start` and `end` as the strongest peak of the spectrum every 1.5 ms, joined while
    it moves on from where it was: pitch and loudness as they are, down to 28 dB under the loudest. A blackcap sings with
    both halves of its voice box: `two` holds the second, unrelated tone that sounds along with a note (see second_voice).
    """
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::BIRD_HOP]
    power = np.abs(np.fft.rfft(frames * np.hanning(size).astype(np.float32), 8 * size)) ** 2 / size**2
    power = np.maximum(power - 2 * np.percentile(power, 20, axis=0), 1e-14)[start // BIRD_HOP : end // BIRD_HOP]
    width = BIRD_RATE / (8 * size)
    band = power[:, int(low / width) : int(high / width)]
    hz = (int(low / width) + band.argmax(1)) * width
    loud = 10 * np.log10(band.max(1) + 1e-14)
    on = np.flatnonzero(loud > np.percentile(loud, 99) - 28)
    # a new note after a gap of 5 ms, or where the peak leaps to another voice
    cuts = np.flatnonzero((np.diff(on) > 3) | (np.abs(np.diff(hz[on])) > 700)) + 1
    step, peak, found = BIRD_HOP / BIRD_RATE, np.percentile(loud, 99), []
    for run in np.split(on, cuts):
        if not len(run) or (run[-1] - run[0]) * step < shortest or loud[run].max() < peak - 25:
            continue
        a, b = run[0], run[-1] + 1
        x, rows = np.linspace(a, b - 1, max(5, round((b - a) * step * 300))), np.arange(a, b)
        pitch = np.interp(x, rows, median_filter(hz[a:b], 3))
        # where the note is faint the peak jitters by a bin or two; where it is loud, its trembling is the bird's
        faint = np.interp(x, rows, loud[a:b]) < loud[a:b].max() - 8
        pitch = np.where(faint, np.convolve(np.pad(pitch, 2, "edge"), np.ones(5) / 5, "valid"), pitch)
        # how much of the note lies beside its line (250 to 1000 Hz off, against what lies on it), for the buzz and smear
        away = np.abs(np.arange(power.shape[1]) * width - hz[a:b, None])
        off = (power[a:b] * ((away > 250) & (away < 1000))).sum() / ((power[a:b] * (away <= 250)).sum() + 1e-20)
        found.append({
            "at": round(float(a * step), 3),
            "seconds": round(float((b - a) * step), 3),
            # the roughness of the engine that spreads as much, found by rendering with different amounts
            "grain": round(float(np.interp(10 * np.log10(off + 1e-6), [-20, -15, -13, -9], [0.08, 0.18, 0.28, 0.45])), 2),
            "pitch": [round(float(v)) for v in pitch],
            "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, rows, loud[a:b]) - loud[a:b].max())],
            "overtones": [0, -26],
            "loud": round(float(min(0, loud[a:b].max() - peak))),
        })
    second_voice(power, width, low, high, hz, found)
    return found


def second_voice(power: np.ndarray, width: float, low: int, high: int, hz: np.ndarray, found: list[dict]) -> None:
    """Add to each note of `sweeps` the tones that sound along with it: peaks within 24 dB of the strongest one that are
    at least 500 Hz from it, are no overtone of it and no echo of what was just sung, lasting 18 ms or more and holding a smooth course. Their
    start and length are parts of the note's length, their loudness is relative to the note's."""
    step, band = BIRD_HOP / BIRD_RATE, (int(low / width), int(high / width))
    tracks: list[list[tuple[int, float, float]]] = []  # of (frame, Hz, dB)
    loudest = power[:, band[0] : band[1]].max(1)
    for i, row in enumerate(power):
        inner = row[band[0] : band[1]]
        main = inner.max()
        before = slice(max(0, i - round(0.25 / step)), max(0, i - round(0.012 / step)))
        past, sung = hz[before], loudest[before]
        for k in np.flatnonzero((inner[1:-1] > inner[:-2]) & (inner[1:-1] >= inner[2:]) & (inner[1:-1] > main / 250)) + 1:
            f = (band[0] + k) * width
            if abs(f - hz[i]) < 500 or any(abs(f / hz[i] / n - 1) < 0.06 for n in (2, 3, 1 / 2, 1 / 3)) or np.any((np.abs(past - f) < 250) & (sung > 6 * inner[k])):  # an echo is 8 dB or more under it
                continue
            db = float(10 * np.log10(inner[k] + 1e-14))
            open_ = [t for t in tracks if 0 < i - t[-1][0] <= 3 and abs(t[-1][1] - f) < 500]
            if open_:
                min(open_, key=lambda t: abs(t[-1][1] - f)).append((i, f, db))
            else:
                tracks.append([(i, f, db)])
    for track in tracks:
        at, f, db = np.array(track).T
        # noise gives short pieces that jump about from frame to frame; a tone holds its course
        if (at[-1] - at[0]) * step < 0.018 or not found or np.median(np.abs(np.diff(f, 2))) > 70:
            continue
        overlap = [min(at[-1] * step, n["at"] + n["seconds"]) - max(at[0] * step, n["at"]) for n in found]
        note = found[int(np.argmax(overlap))]
        under = db.max() - 10 * np.log10(power[int(note["at"] / step) : int((note["at"] + note["seconds"]) / step) + 1, band[0] : band[1]].max() + 1e-14)
        if max(overlap) <= 0 or under < -24:
            continue
        x = np.linspace(at[0], at[-1], max(5, round((at[-1] - at[0]) * step * 200)))
        note.setdefault("two", []).append({
            "at": round(float((at[0] * step - note["at"]) / note["seconds"]), 2),
            "length": round(float((at[-1] - at[0]) * step / note["seconds"]), 2),
            "pitch": [round(float(v)) for v in np.interp(x, at, median_filter(f, 3))],
            "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, at, db) - db.max())],
            "loud": round(float(min(0, under))),
        })


def phrase(folder: pathlib.Path, setup: tuple[int, int, int, int, float], number: int | str, ending: str, start: float, end: float, whole: bool = False, every: bool = False,
           legato: bool = False) -> dict:
    """The phrase between `start` and `end`, from its first note on. A `whole` one keeps each note where it was, with finer
    curves, `every` one keeps them too, in motifs."""
    early = max(0.0, start - 3)
    command = ["ffmpeg", "-v", "error", "-ss", str(early), "-t", str(end + 3 - early), "-i", str(download(folder, number, ending))]
    raw = subprocess.run([*command, "-ac", "1", "-ar", str(BIRD_RATE), "-f", "f32le", "-"], capture_output=True, check=True)
    sound, span = np.frombuffer(raw.stdout, np.float32), (round((start - early) * BIRD_RATE), round((end - early) * BIRD_RATE))
    found = sweeps(sound, *span, *setup[:3], setup[4]) if legato else notes(sound, *span, *setup, whole, every)
    if not found:
        raise ValueError(f"no notes in {number} between {start} and {end} s")
    first = found[0]["at"]
    moved = [{**note, "at": round(note["at"] - first, 3)} for note in found]
    parts = [{"at": 0, "notes": moved}] if whole else motifs(moved) if every else sections(moved)
    return {"seconds": round(max(n["at"] + n["seconds"] for n in found) - first, 3), "sections": parts}


def audio(folder: pathlib.Path, source: Source, part: tuple[float, float], rate: int = RATE) -> np.ndarray:
    """The sound of a recording between the two moments of `part`, in seconds."""
    path = download(folder, source, "mp3") if isinstance(source, str) else download(folder, *source)
    cut = ["-ss", str(part[0]), "-t", str(part[1] - part[0])]
    raw = subprocess.run(["ffmpeg", "-v", "error", *cut, "-i", str(path), "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(raw.stdout, np.float32)


def trace(sound: np.ndarray, low: float, high: float, overtones: int, size: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Pitch and power of each overtone for every 5 ms, from windows of `size` samples."""
    size = size or (SIZE if low > 300 else 2 * SIZE)
    pad = 4 * size
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::HOP]
    power = np.abs(np.fft.rfft(frames * np.hanning(size), pad)) ** 2 / size**2
    power = np.maximum(power - np.percentile(power, 20, axis=0), 1e-14)  # what is always there is not the animal
    width = RATE / pad
    pitches = np.geomspace(low, high, 120)
    at = lambda f: power[:, np.minimum(np.round(f / width).astype(int), power.shape[1] - 1)]
    score = np.sum([np.log(at(pitches * k) + 1e-9) / k**0.7 for k in range(1, min(overtones, 5) + 1)], axis=0)
    # the best path that does not jump
    jump = 12 * np.abs(np.subtract.outer(np.arange(120), np.arange(120)) / 120) ** 1.0
    best, back = score[0], []
    for row in score[1:]:
        options = best[:, None] - 4 * jump
        back.append(options.argmax(0))
        best = options.max(0) + row
    path = [int(best.argmax())]
    for step in reversed(back):
        path.append(int(step[path[-1]]))
    pitch = median_filter(pitches[np.array(path[::-1])], 5)
    reach = max(1, round(0.03 * low / width))
    rows = np.arange(len(pitch))
    tone = np.stack([sum(power[rows, np.minimum(np.round(pitch * k / width).astype(int) + d, power.shape[1] - 1)] for d in range(-reach, reach + 1)) for k in range(1, overtones + 1)], 1)
    return pitch, tone


def loudness(tone: np.ndarray) -> np.ndarray:
    """dB of all overtones together, smoothed over 35 ms."""
    return 10 * np.log10(np.convolve(tone.sum(1), np.ones(7) / 7, "same") + 1e-13)


def curves(pitch: np.ndarray, tone: np.ndarray, loud: np.ndarray, a: int, b: int, points: int) -> dict:
    """What the page needs of the call from frame `a` to `b`."""
    x = np.linspace(a, b, points)
    parts = 10 * np.log10(tone[a : b + 1].sum(0) / tone[a : b + 1].sum(0).max() + 1e-6)
    return {
        "seconds": round((b - a) * HOP / RATE, 3),
        "pitch": [round(float(v)) for v in np.interp(x, np.arange(len(pitch)), pitch)],
        "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, np.arange(len(loud)), loud) - loud[a : b + 1].max())],
        "overtones": [round(float(v)) for v in parts],
    }


def picked(folder: pathlib.Path, source: str, start: float, end: float, low: float, high: float, size: int) -> dict:
    """The call between `start` and `end`, down to 18 dB under its peak. Three seconds around it show what is always there."""
    pitch, tone = trace(audio(folder, source, (start - 3, end + 3)), low, high, WHALE_OVERTONES, size)
    loud = loudness(tone)
    first = round(3 * RATE / HOP)
    inside = loud[first : first + round((end - start) * RATE / HOP)]
    heard = first + np.flatnonzero(inside > inside.max() - 18)
    call = curves(pitch, tone, loud, int(heard[0]), int(heard[-1]), WHALE_POINTS)
    return {"at": round(start - 3 + heard[0] * HOP / RATE, 2), **call, "overtones": audible(call["overtones"])}


def audible(overtones: list[int]) -> list[int]:
    """Without the last ones 40 dB under the strongest: they can't be heard, and each costs the page time."""
    return overtones[: max(n for n, db in enumerate(overtones) if db > -40) + 1]


def calls(sound: np.ndarray, low: float, high: float, shortest: float, longest: float, count: int, overtones: int, depth: float) -> list[dict]:
    pitch, tone = trace(sound, low, high, overtones)
    loud = loudness(tone)
    found = []
    for peak in find_peaks(loud, distance=int(shortest * RATE / HOP))[0]:
        a = b = peak
        while a > 0 and loud[a - 1] > loud[peak] - depth:
            a -= 1
        while b < len(loud) - 1 and loud[b + 1] > loud[peak] - depth:
            b += 1
        span = (b - a) * HOP / RATE
        if shortest <= span <= longest and loud[peak] == loud[a : b + 1].max() and not any(a < e and b > s for s, e, _ in found):
            found.append((a, b, loud[peak]))
    found = sorted(sorted(found, key=lambda c: -c[2])[:count])
    most = max(c[2] for c in found)
    return [{"at": round(a * HOP / RATE, 2), **curves(pitch, tone, loud, a, b, POINTS), "loud": round(float(top - most))} for a, b, top in found]


if __name__ == "__main__":
    folder = pathlib.Path(sys.argv[1])
    only = sys.argv[2:]
    goal = pathlib.Path(__file__).with_name("model.json")
    model = json.loads(goal.read_text())
    table = {kind: found for kind, found in model.get("calls", {}).items() if kind in SOURCES or kind in BIRDS or kind in PICKED or kind in ("sparrows", "jackdaws", "goose", "tremolo", "whale", "seal")}
    if not only or "tremolo" in only:
        table["tremolo"] = [tremolo(folder, *row) for row in TREMOLOS]
        for row, c in zip(TREMOLOS, table["tremolo"]):
            print(f"tremolo {row[0]} {row[1]:6.2f} s {c['seconds']:.2f} s  {c['rate']} /s  {c['depth']} st  {c['dip']} dB  {c['pitch']}  {c['level']}  over {c['overtones']}")
    if not only or "goose" in only:
        table["goose"] = [honk(folder, *row) for row in GOOSE]
        for (source, _), found in zip(GOOSE, table["goose"]):
            for c in found:
                print(f"goose {source[0]} +{c['at']:.2f} {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  rough {c['rough']}  {c['loud']} dB")
    if not only or "seal" in only:
        table["seal"] = [heard(folder, *row, 6) for row in MOANS]
        for row, c in zip(MOANS, table["seal"]):
            print(f"seal {row[0]} {row[1]:6.2f} s {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}")
    for kind, (setup, rows) in BIRDS.items():
        if only and kind not in only:
            continue
        table[kind] = [phrase(folder, setup, *row, whole=kind in WHOLE, every=kind in EVERY, legato=kind in LEGATO) for row in rows]
        for row, found in zip(rows, table[kind]):
            pitches = [n["pitch"][len(n["pitch"]) // 2] for s in found["sections"] for n in s["notes"]]
            print(f"{kind} {row[0]} {row[2]:6.2f} s {found['seconds']:.2f} s, {len(pitches)} notes: {pitches}, times {[s.get('times', 1) for s in found['sections']]}")
    for kind, (low, high, size, overtones, rows) in PICKED.items():
        if only and kind not in only:
            continue
        phrases = [phrased(folder, source, spans, low, high, size, overtones, DEPTHS.get(kind, 18)) for source, spans in rows]
        table[kind] = phrases if kind in PHRASED else [note for notes in phrases for note in notes]
        if kind == "dove":
            for coo in (note for notes in phrases for note in notes):
                coo["pitch"] = smooth_coo(coo["pitch"])
        print(kind)
        for (source, _), found in zip(rows, phrases):
            for c in found:
                print(f"  {source} +{c['at']:.2f} {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}  {c['loud']} dB")
    if not only or "jackdaws" in only:
        table["jackdaws"] = []
        for number, ending, spans in JACKDAWS:
            for start, end in spans:
                c = jackdaw(folder, number, ending, start, end)
                if c:
                    table["jackdaws"].append(c)
                    print(f"jackdaws {number} {start:6.2f} s {c['seconds']:.3f} s  {c['pitch'][0]}-{c['pitch'][-1]} Hz  over {c['overtones']}")
    if not only or "sparrows" in only:
        table["sparrows"] = [chirp(folder, number, ending, start, end) for number, ending, spans in SPARROWS for start, end in spans]
        for c in table["sparrows"]:
            print(f"sparrows {c['kind']} {c['seconds']:.3f} s, {len(c['lines'])} lines")
    for kind, (source, low, high, shortest, longest, count, overtones, part, depth) in SOURCES.items():
        if only and kind not in only:
            continue
        table[kind] = calls(audio(folder, source, part), low, high, shortest, longest, count, overtones, depth)
        print(kind)
        for c in table[kind]:
            print(f"  {c['at']:6.2f} s {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}  {c['loud']} dB")
    if not only or "whale" in only:
        table["whale"] = {kind: [picked(folder, *row) for row in rows] for kind, rows in WHALES.items()}
        source, low, high, shortest, longest, count, overtones, part, depth = WAILS
        table["whale"]["wail"] = [c | {"overtones": audible(c["overtones"])} for c in calls(audio(folder, source, part), low, high, shortest, longest, count, overtones, depth)]
        for kind, found in table["whale"].items():
            for c in found:
                print(f"{kind} {c['at']:7.2f} s {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}")
    goal.write_text(json.dumps(model | {"calls": table}, separators=(",", ":")))
