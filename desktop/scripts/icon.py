from PIL import Image, ImageDraw
import sys
def art(n):
    k=8; S=n*k; im=Image.new("RGBA",(S,S),(0,0,0,0)); d=ImageDraw.Draw(im); d.rounded_rectangle((0,0,S-1,S-1),S*.23,fill=(13,15,20,255))
    # an orange pit board stripe and a white P cut on the same slant
    s=.13; p=lambda x,y:((x+(1-y)*s-s/2)*S,y*S)
    d.polygon([p(.17,.18),p(.29,.18),p(.29,.82),p(.17,.82)],fill=(255,106,31,255))
    d.polygon([p(.37,.18),p(.50,.18),p(.50,.82),p(.37,.82)],fill=(255,255,255,255))
    d.polygon([p(.50,.18),p(.74,.18),p(.83,.28),p(.83,.47),p(.74,.57),p(.50,.57),p(.50,.45),p(.68,.45),p(.71,.42),p(.71,.33),p(.68,.30),p(.50,.30)],fill=(255,255,255,255))
    return im.resize((n,n),Image.LANCZOS)
ims=[art(n) for n in (256,128,64,48,32,24,16)]; ims[0].save(sys.argv[1],sizes=[i.size for i in ims],append_images=ims[1:]); art(256).save(sys.argv[2])
