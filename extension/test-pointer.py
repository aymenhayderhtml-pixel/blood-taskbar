# Runs inside test-pointer.sh: moves a virtual mouse in the private shell and checks the bar.
import os,sys,time
from gi.repository import Gio,GLib
S=sys.argv[1]; V=GLib.Variant
bus=Gio.bus_get_sync(Gio.BusType.SESSION)
def call(n,p,i,m,a=None): return bus.call_sync(n,p,i,m,a,None,0,20000,None).unpack()
def ev(js): return call('org.gnome.Shell','/org/gnome/Shell','org.gnome.Shell','Eval',V('(s)',(js,)))[1]
def shot(n): call('org.gnome.Shell.Screenshot','/org/gnome/Shell/Screenshot','org.gnome.Shell.Screenshot','Screenshot',V('(bbs)',(False,False,f'{S}/{n}.png')))
D=('org.gnome.Mutter.DisplayConfig','/org/gnome/Mutter/DisplayConfig','org.gnome.Mutter.DisplayConfig')
serial,mons,_,_=call(*D,'GetCurrentState')
call(*D,'ApplyMonitorsConfig',V('(uua(iiduba(ssa{sv}))a{sv})',(serial,1,[(0,0,1.5,0,True,[(mons[0][0][0],mons[0][1][0][0],{})])],{})))
time.sleep(2)
R=('org.gnome.Mutter.RemoteDesktop','/org/gnome/Mutter/RemoteDesktop','org.gnome.Mutter.RemoteDesktop')
s=(R[0],call(*R,'CreateSession')[0],R[0]+'.Session'); call(*s,'Start')
def move(dx,dy): call(*s,'NotifyPointerMotionRelative',V('(dd)',(float(dx),float(dy)))); time.sleep(.2)
def click(b=272):
    for v in (True,False): call(*s,'NotifyPointerButton',V('(ib)',(b,v))); time.sleep(.08)
    time.sleep(1.2)
bad = 0
def check(name, js, want):
    global bad
    got = ev(js)
    if got != want: bad += 1
    print('ok   ' if got == want else 'FAIL ', name, '' if got == want else f'{got} not {want}')
x = "String(global.get_window_actors().find(a => a.meta_window.title === 'Blood taskbar').translation_x)"
overview = "[Main.overview.visible, Main.overview.dash.showAppsButton.checked].join()"
ev('Main.overview.hide()'); move(400, 300); time.sleep(1)
check('fits the screen after a scale change', "(r => [r.x, r.y, r.width, r.height].join())(global.get_window_actors().find(a => a.meta_window.title === 'Blood taskbar').meta_window.get_frame_rect())", '"0,32,56,688"')
check('hidden when the mouse is away', x, '"-56"')
move(-3000, 0); time.sleep(.5)
check('left edge brings it in', x, '"0"')
move(28, 0); time.sleep(1)
check('stays while the mouse is on it', x, '"0"'); shot('desktop')
move(300, 0); time.sleep(.8)
check('hides after the mouse leaves', x, '"-56"')
move(-3000, 0); move(300, 0); time.sleep(.8)
check('quick in and out does not leave it open', x, '"-56"')
move(-3000, 3000); move(0, -20); time.sleep(.4); move(28, 0); click()
check('dots open the app grid', overview, '"true,true"')
move(0, -48); time.sleep(.3); shot('app-grid'); move(0, 48); click()
check('dots close it again', overview, '"false,false"')
move(400, 0); time.sleep(.8)
check('hidden after the overview', x, '"-56"')
menu = "Main.extensionManager.lookup('blood-taskbar@local').stateObj._bar._menu.isOpen"
move(-3000, -3000); move(0, 56); time.sleep(.5); move(28, 0); time.sleep(.6); click(273)
check('right click opens the menu', menu, 'true')
move(100, 0); time.sleep(.8); check('the bar stays beside it', x, '"0"'); shot('menu')
move(600, 200); click(); check('a click elsewhere closes it', menu, 'false'); check('and the bar hides', x, '"-56"')
def launch(): ev("imports.gi.Shell.AppSystem.get_default().lookup_app('blood-taskbar.desktop').activate()")
win = "global.get_window_actors().map(a => a.meta_window).find(w => w.title === 'Blood Monitor')"
def at(dx, dy): # moves to a place in the settings window
    r = [int(v) for v in ev(f"(r => [r.x, r.y].join())({win}.get_frame_rect())").strip('"').split(',')]
    move(-3000, -3000); move(r[0] + dx, r[1] + dy); time.sleep(.8)
def close(): at(391, 26); click()
state = f"Main.extensionManager.lookup('blood-taskbar@local').state"
launch(); time.sleep(1)
check('opening the app shows the bar', x, '"0"')
check('and opens its window, known as the app', f"[{win}?.has_focus(), imports.gi.Shell.WindowTracker.get_default().get_window_app({win})?.get_id()].join()", '"true,blood-taskbar.desktop"')
shot('window')
time.sleep(3)
check('and it stays', x, '"0"')
move(-3000, 0); move(28, 0); time.sleep(.5); move(400, 0); time.sleep(.8)
check('until the mouse has been on it', x, '"-56"')
frame = f"(r => [r.x, r.y, r.width, r.height].join())({win}.get_frame_rect())"
at(307, 26); click(); time.sleep(1.5); check('the expand button makes it wide, in the middle', frame, '"68,56,1200,640"'); shot('window-wide')
at(1087, 26); click(); time.sleep(.5); check('and small again', frame, '"458,81,420,590"')
move(-3000, 0); move(500, 0); time.sleep(.8)
at(349, 26); click(); check('the minus hides it', f"{win}.minimized", 'true')
ev(f"Main.extensionManager.lookup('blood-taskbar@local').stateObj._bar._command('A\\t' + {win}.get_id())"); time.sleep(1); check('its icon in the bar brings it back', f"[{win}.minimized, {win}.has_focus()].join()", '"false,true"')
move(-3000, 0); move(500, 0); time.sleep(.8)
before = ev(f"String({win}.get_frame_rect().x)")
at(150, 25); call(*s, 'NotifyPointerButton', V('(ib)', (272, True))); time.sleep(.2)
for _ in range(5): move(20, 0)
call(*s, 'NotifyPointerButton', V('(ib)', (272, False))); time.sleep(.5)
check('its top edge moves the window', f"String({win}.get_frame_rect().x > {before.strip(chr(34))})", '"true"')
close(); check('the cross closes it', f"String({win})", '"undefined"')
move(-3000, 0); move(500, 0); time.sleep(.8)
ev("Main.overview.show()"); time.sleep(.8); ev("Main.overview.searchEntry.set_text('blood')"); time.sleep(1.5); shot('search')
launch(); ev('Main.overview.hide()'); time.sleep(1.2)
check('opening it from search shows the bar', x, '"0"')
check('and opens the window again after it was closed', f"String({win}?.has_focus())", '"true"')
close()
def scale(v):
    serial, mons, _, _ = call(*D, 'GetCurrentState')
    call(*D, 'ApplyMonitorsConfig', V('(uua(iiduba(ssa{sv}))a{sv})', (serial, 1, [(0, 0, v, 0, True, [(mons[0][0][0], mons[0][1][0][0], {})])], {})))
    time.sleep(1.5)
scale(2.0); launch(); time.sleep(2)
inside = f"(r => r.x >= 56 && r.y >= 32 && r.x + r.width <= 960 && r.y + r.height <= 540)({win}.get_frame_rect())"
check('fits a small screen', inside, 'true')
part = 508 * 120 // 590 / 120
at(307 * part, 26 * part); click(); time.sleep(1); check('also when expanded there', f"{inside} && {win}.get_frame_rect().width > 850", 'true'); shot('window-small-screen')
ev(f"{win}.delete(0)"); time.sleep(.5); scale(1.5)
ev("Main.extensionManager.disableExtension('blood-taskbar@local')"); time.sleep(1); check('turned off', state, '2')
# changed code runs after off and on, without a new login
code = open(os.environ['ext'] + '/bar.js').read()
open(os.environ['ext'] + '/bar.js', 'w').write(code + "\nglobalThis.bloodReloaded = 'yes';\n")
launch(); time.sleep(2)
check('changed code was loaded', "String(globalThis.bloodReloaded)", '"yes"')
check('opening it turns the bar on', state, '1'); check('and shows it', x, '"0"')
sys.exit(bad > 0)
