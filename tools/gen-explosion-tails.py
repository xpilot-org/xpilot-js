#!/usr/bin/env python3
"""Builds the longer ship.explode.{1,2}.{ogg,mp3}: the shipped Soundza explosion plus a generated low-rumble tail.
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-explosion-tails.py
The pack only has short explosions (0.73 s and 0.60 s), which sound "stumpy". This keeps the original punch and lays a
generated (GPL) decaying low rumble underneath, so each explosion lasts ~1.8 s: body + low rumble + tail.
Input: the pristine shipped samples are read from tools/explosion-src/ (copies of the 0.5.21 files) so reruns are reproducible."""
import numpy as np, wave, subprocess, os
sr=48000
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D=os.path.join(ROOT,"client/public/audio/vector-arcade")+"/"
SRC=os.path.join(ROOT,"tools/explosion-src")+"/"
def load(p):
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-ac","1","-ar","48000","/tmp/ex.wav"],check=True)
    w=wave.open("/tmp/ex.wav"); return np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(float)/32768
def filt(x,fc,kind,order=2):
    N=len(x); f=np.fft.rfftfreq(N,1/sr); X=np.fft.rfft(x)
    if kind=="lp": H=1/np.sqrt(1+(f/fc)**(2*order))
    else: r=(f/max(fc,1e-6))**(2*order); H=np.sqrt(r/(1+r))
    return np.fft.irfft(X*H,N)
def build(name, total, seed, tail_db=1.0):
    src=load(SRC+name+".ogg")
    N=int(total*sr); out=np.zeros(N); out[:len(src)]=src[:N]
    rng=np.random.default_rng(seed)
    t=np.arange(N)/sr
    # low rumble: brown-ish noise, band 35-220 Hz, plus a little mid "debris" noise 200-900 Hz that dies faster
    w=rng.standard_normal(N)
    brown=np.cumsum(w); brown-=np.linspace(brown[0],brown[-1],N)
    rum=filt(filt(brown,220,"lp",2),35,"hp",2)
    mid=filt(filt(rng.standard_normal(N),900,"lp"),200,"hp")
    # envelope: quick rise (25 ms), hold briefly, slow decay; starts just after the punch
    env=np.minimum(1,t/0.025)*np.exp(-np.maximum(t-0.12,0)/0.62)
    env_mid=np.minimum(1,t/0.02)*np.exp(-np.maximum(t-0.05,0)/0.30)
    tail=rum/np.std(rum)*env + 0.35*mid/np.std(mid)*env_mid
    # fade the tail out over the last 250 ms so it ends at silence
    fo=int(0.25*sr); tail[-fo:]*=np.linspace(1,0,fo)**1.5
    # level: tail sits tail_db below the source rms (source measured over its own length)
    ref=np.sqrt((src**2).mean())
    tail*= ref*10**(tail_db/20)/np.sqrt((tail[:int(0.4*sr)]**2).mean())
    out=out+tail
    # gentle saturation-free peak control: normalise to the source peak if louder
    # keep the punch: match the original's level over its first 250 ms, then hold the peak at or below the original peak
    n=int(0.25*sr); out*= np.sqrt((src[:n]**2).mean())/np.sqrt((out[:n]**2).mean())
    pk_src=np.abs(src).max(); pk=np.abs(out).max()
    if pk>pk_src: out*=pk_src/pk
    return out
for i,(name,total,seed) in enumerate([("ship.explode.1",1.8,11),("ship.explode.2",1.8,12)]):
    y=build(name,total,seed)
    p="/tmp/"+name+".wav"; w=wave.open(p,"wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((np.clip(y,-1,1)*32767).astype(np.int16).tobytes()); w.close()
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libopus","-b:a","64k","-ar","48000","-ac","1",D+name+".ogg"],check=True)
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libmp3lame","-b:a","96k","-ar","48000","-ac","1",D+name+".mp3"],check=True)
    print(name,"done")
