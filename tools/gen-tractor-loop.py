#!/usr/bin/env python3
"""Generates client/public/audio/vector-arcade/ship.tractor.loop.{ogg,mp3}: a seamless electric tractor-beam buzz.
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-tractor-loop.py
A soft 92 Hz electric hum (harmonics rolled off, low-passed at 1.8 kHz so it is not harsh) with a gentle 5.5 Hz warble
(amplitude +-18%, slight vibrato). Every partial and modulation rate is an integer number of cycles over the 4.0 s loop
and the synthesis is periodic, so the loop point is seamless by construction."""
import numpy as np, wave, subprocess, os
sr=48000; T=4.0; N=int(sr*T)
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(ROOT,"client/public/audio/vector-arcade/ship.tractor.loop")
t=np.arange(N)/sr
def cyc(hz): return round(hz*T)/T          # snap to a whole number of cycles per loop
f0=cyc(92.0); fw=cyc(5.5)
x=np.zeros(N)
for h,a in [(1,1.0),(2,0.55),(3,0.42),(4,0.22),(5,0.18),(6,0.09),(7,0.07),(8,0.04),(9,0.03),(11,0.015)]:
    x+=a*np.sin(2*np.pi*f0*h*t + 0.35*h*np.sin(2*np.pi*fw*t))/h**0.35   # odd-ish harmonics: buzzy but soft
x+=0.25*np.sign(np.sin(2*np.pi*f0*t))*np.exp(-0*t) * 0  # (no hard square)
f=np.fft.rfftfreq(N,1/sr); X=np.fft.rfft(x)
X/=np.sqrt(1+(f/1800)**6); X*= np.sqrt((f/70)**4/(1+(f/70)**4))
x=np.fft.irfft(X,N)
x*=1+0.18*np.sin(2*np.pi*fw*t)+0.06*np.sin(2*np.pi*cyc(11.0)*t+1.0)
x*=10**(-18/20)/np.sqrt(np.mean(x**2))
pk=np.abs(x).max(); print("peak %.3f (%.1f dBFS), seam jump %.4f"%(pk,20*np.log10(pk),abs(x[0]-x[-1])))
w="/tmp/tractor.wav"; wf=wave.open(w,"wb"); wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr)
wf.writeframes((np.clip(x,-1,1)*32767).astype(np.int16).tobytes()); wf.close()
subprocess.run(["ffmpeg","-loglevel","error","-y","-i",w,"-c:a","libopus","-b:a","64k","-ar","48000","-ac","1",OUT+".ogg"],check=True)
subprocess.run(["ffmpeg","-loglevel","error","-y","-i",w,"-c:a","libmp3lame","-b:a","96k","-ar","48000","-ac","1",OUT+".mp3"],check=True)
