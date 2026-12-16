#!/usr/bin/env python3
"""Generates two small 0.5.23 cues (GPL, generated here): item.bounce.{ogg,mp3} and item.pickup.{ogg,mp3}.
Needs numpy + ffmpeg. Run from the repo root:  python3 tools/gen-small-sfx.py
- item.bounce: a short (~0.14 s) soft tink/thud: a damped 620 Hz partial plus a low 180 Hz thud, quick decay.
- item.pickup: a short two-note rising chime (E6 -> B6, ~0.32 s) with soft bell partials, replacing the coin blip."""
import numpy as np, wave, subprocess, os, sys
sr=48000
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D=os.path.join(ROOT,"client/public/audio/vector-arcade")+"/"
def write(name,x,peak_db):
    x=x-np.mean(x); fi=int(0.002*sr); x[:fi]*=np.linspace(0,1,fi); fo=int(0.02*sr); x[-fo:]*=np.linspace(1,0,fo)
    x*=10**(peak_db/20)/np.abs(x).max()
    p="/tmp/"+name+".wav"; w=wave.open(p,"wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((x*32767).astype(np.int16).tobytes()); w.close()
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libopus","-b:a","64k","-ar","48000","-ac","1",D+name+".ogg"],check=True)
    subprocess.run(["ffmpeg","-loglevel","error","-y","-i",p,"-c:a","libmp3lame","-b:a","96k","-ar","48000","-ac","1",D+name+".mp3"],check=True)
    print(name, round(len(x)/sr,3),"s")
# bounce
t=np.arange(int(0.14*sr))/sr
b=(np.sin(2*np.pi*620*t)*np.exp(-t/0.028)+0.35*np.sin(2*np.pi*1240*t)*np.exp(-t/0.012)+0.8*np.sin(2*np.pi*180*t)*np.exp(-t/0.045))
write("item.bounce",b,-6.0)
# pickup chime
def note(f,dur,amp):
    t=np.arange(int(dur*sr))/sr
    env=(1-np.exp(-t/0.004))*np.exp(-t/0.11)
    return amp*(np.sin(2*np.pi*f*t)+0.25*np.sin(2*np.pi*2*f*t)*np.exp(-t/0.05)+0.08*np.sin(2*np.pi*3*f*t)*np.exp(-t/0.03))*env
N=int(0.32*sr); c=np.zeros(N)
a=note(1318.5,0.2,1.0); c[:len(a)]+=a
k=int(0.09*sr); b2=note(1975.5,0.23,0.9); c[k:k+len(b2)]+=b2[:N-k]
write("item.pickup",c,-6.0)
