# Makes assets/car_dmg.pwm again after a change of assets/car.pwm: py -3.11 -I make.py <app folder> [work folder]. Needs numpy, pillow is not needed; Blender only for the light in the corners.
import sys,os,subprocess
here=os.path.dirname(os.path.abspath(__file__)); app=os.path.abspath(sys.argv[1]); W=os.path.abspath(sys.argv[2]) if len(sys.argv)>2 else app+'/build/car_damage'; os.makedirs(W,exist_ok=True); car=app+'/assets/car.pwm'; B='C:/Program Files/Blender Foundation/Blender 5.1/blender.exe'
def slot(mb,*c): subprocess.run([sys.executable,'-I',app+'/tools/slot.py','-m',str(mb),'--',*c],check=True) if os.path.exists(app+'/tools/slot.py') else subprocess.run(c,check=True)
slot(900,sys.executable,'-I',here+'/dmg.py',car,W); slot(900,B,'-b','--factory-startup','-noaudio','-t','2','-P',here+'/ao_dmg.py','--',W,car); slot(900,sys.executable,'-I',here+'/dmg_pack.py',W,car,app+'/assets/car_dmg.pwm')
