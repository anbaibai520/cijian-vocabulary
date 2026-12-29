"""从桌面打开，重复启动时复用已有的本机服务。"""
import sys, threading, time, webbrowser, json, ctypes
from urllib.request import build_opener, ProxyHandler
sys.dont_write_bytecode=True
import server
client=build_opener(ProxyHandler({}))
def active():
    try:
        with client.open(server.BASE+'/api/id',timeout=1) as res:
            return json.load(res).get('monitor')=='cijian-v1'
    except Exception:return False
def open_when_ready():
    for i in range(24):
        if active():
            webbrowser.open(server.BASE+'/')
            return
        time.sleep(.25)
    ctypes.windll.user32.MessageBoxW(0,'本机监控服务未启动，请检查 18761 端口是否被占用。','词间',16)
if active():webbrowser.open(server.BASE+'/')
else:
    threading.Thread(target=open_when_ready).start()
    try:server.run()
    except OSError:pass
