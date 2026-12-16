#!/usr/bin/env python3
"""Generates client/public/audio/vector-arcade/ship.thrust.loop.{ogg,mp3} (steady rocket-engine roar loop).
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-thrust-loop.py
Why: the Soundza "Space Engine 2" sample was 89% below 100 Hz with harmonic peaks at 48/70/96 Hz, i.e. a buzz.
0.5.22: the first generated loop breathed. Its cutoff crossfade (2 cycles per 4.75 s loop = 0.42 Hz) moved the spectral
centroid by ~20% and the +-10% amplitude flutter added slow loudness movement, which was heard as waves coming and going.
This version has NO slow modulation at all: a fixed filter, constant level, and a longer 9.5 s loop so the seam is rarer.
Filtering is done in the FFT domain (circular), so the loop is seamless by construction."""
import numpy as np, wave
sr=48000; T=9.5; N=int(sr*T); rng=np.random.default_rng(20261216)
f=np.fft.rfftfreq(N,1/sr)
def lp(x,fc,order=2):
    X=np.fft.rfft(x); H=1/np.sqrt(1+(f/fc)**(2*order)); return np.fft.irfft(X*H,N)
def hp(x,fc,order=2):
    X=np.fft.rfft(x); r=(f/fc)**(2*order); H=np.sqrt(r/(1+r)); return np.fft.irfft(X*H,N)
white=rng.standard_normal(N)
X=np.fft.rfft(white); body=np.fft.irfft(X/np.sqrt(np.maximum(f,60)/60),N)   # pink tilt: audible roar band
x=hp(lp(body,850),70)                                                       # fixed cutoff, no LFO
hiss_src=hp(lp(rng.standard_normal(N),3200),1200)                            # faint steady air hiss (jet character)
x=x+hiss_src*0.10*np.std(x)/np.std(hiss_src)
x=hp(x,60,2)
x*=10**(-16/20)/np.sqrt((x**2).mean())                                       # rms -16 dBFS, same loudness as before
pk=np.abs(x).max(); print("peak %.3f (%.1f dBFS)"%(pk,20*np.log10(pk)))
if pk>10**(-3/20): x*=10**(-3/20)/pk
w16=(np.clip(x,-1,1)*32767).astype(np.int16)
wf=wave.open("thrust_new.wav","wb"); wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr); wf.writeframes(w16.tobytes()); wf.close()

import subprocess
OUT="client/public/audio/vector-arcade/ship.thrust.loop"
subprocess.run(["ffmpeg","-loglevel","error","-y","-i","thrust_new.wav","-c:a","libopus","-b:a","64k","-ar","48000","-ac","1",OUT+".ogg"],check=True)
subprocess.run(["ffmpeg","-loglevel","error","-y","-i","thrust_new.wav","-c:a","libmp3lame","-b:a","96k","-ar","48000","-ac","1",OUT+".mp3"],check=True)
