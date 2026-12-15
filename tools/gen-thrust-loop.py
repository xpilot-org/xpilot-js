#!/usr/bin/env python3
"""Generates client/public/audio/vector-arcade/ship.thrust.loop.{ogg,mp3} (rocket-engine roar loop).
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-thrust-loop.py  (writes thrust_new.wav, then encodes it)
Why: the Soundza "Space Engine 2" sample was 89% below 100 Hz with harmonic peaks at 48/70/96 Hz, i.e. a buzz.
The loop is periodic by construction (all modulation uses whole cycles per loop), so it is seamless."""

import numpy as np, wave
sr=48000; N=int(sr*4.75); rng=np.random.default_rng(20261214)
f=np.fft.rfftfreq(N,1/sr)
def lp(x,fc,order=2):
    X=np.fft.rfft(x); H=1/np.sqrt(1+(f/fc)**(2*order)); return np.fft.irfft(X*H,N)
def hp(x,fc,order=2):
    X=np.fft.rfft(x); r=(f/fc)**(2*order); H=np.sqrt(r/(1+r)); return np.fft.irfft(X*H,N)
white=rng.standard_normal(N)
# brown-ish body: 1/f amplitude tilt (pink) from 60 Hz up, then low-passed; keeps energy in the audible 100-1000 Hz roar band
X=np.fft.rfft(white); tilt=1/np.sqrt(np.maximum(f,60)/60); body=np.fft.irfft(X*tilt,N)
a=hp(lp(body,520),70); b=hp(lp(body,1250),70)      # two lowpass settings, crossfaded by a slow periodic LFO = "breathing" cutoff
t=np.arange(N)/sr; T=N/sr
def per(k,ph): return np.sin(2*np.pi*k*t/T+ph)      # integer cycles per loop: perfectly periodic
w=0.5+0.5*(0.5*per(2,0.3)+0.3*per(5,1.7)+0.2*per(11,4.1))
x=(1-w)*a+w*b
hiss=hp(lp(white,3200),1200)*0.10*np.std(x)/np.std(hp(lp(white,3200),1200))   # faint air hiss for jet character
x=x+hiss
am=1+0.10*(0.5*per(3,2.0)+0.3*per(7,0.4)+0.2*per(17,5.0))   # +-10% random-ish flutter
x=x*am
x=hp(x,60,2)
x*=10**(-16/20)/np.sqrt((x**2).mean())    # rms -16 dBFS, like the old loop
pk=np.abs(x).max(); print("peak",pk, 20*np.log10(pk))
if pk>10**(-3/20): x*=10**(-3/20)/pk; print("limited to -3 dB peak; rms now",20*np.log10(np.sqrt((x**2).mean())))
w16=(np.clip(x,-1,1)*32767).astype(np.int16)
wf=wave.open("thrust_new.wav","wb"); wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr); wf.writeframes(w16.tobytes()); wf.close()


import subprocess
OUT = "client/public/audio/vector-arcade/ship.thrust.loop"
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "thrust_new.wav", "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1", OUT + ".ogg"], check=True)
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "thrust_new.wav", "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "48000", "-ac", "1", OUT + ".mp3"], check=True)
