"""Static local diagrams for Markdown. No browser, script execution or network."""
from hashlib import sha256
from pathlib import Path
import math
import os
import re
import tempfile
from urllib.parse import unquote
from xml.etree import ElementTree as ET

SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)
MAX_SVG = 512 * 1024
MAX_FIGURES = 16


def svg_source(raw):
    if len(raw) > MAX_SVG or re.search(r"<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet", raw, re.I):
        raise ValueError("Unsafe or oversized SVG")
    root = ET.fromstring(raw)
    if root.tag not in ("svg", "{%s}svg" % SVG):
        raise ValueError("Invalid SVG")
    allowed = set("svg g defs rect circle ellipse line polyline polygon path text tspan title desc clipPath linearGradient radialGradient stop marker mask pattern symbol use style".split())
    for i, el in enumerate(root.iter()):
        if i > 5000 or el.tag.split("}")[-1] not in allowed:
            raise ValueError("Unsupported SVG element")
        for key, value in el.attrib.items():
            name = key.split("}")[-1].lower()
            if name.startswith("on") or name in ("src", "base") or name == "href" and not value.startswith("#"):
                raise ValueError("External reference")
        css = " ".join(el.attrib.values())
        if el.tag.endswith("style"):
            css += el.text or ""
        if re.search(r"@|\\|/\*|url\s*\(\s*(?!#)|(?:file|data|https?):", css, re.I):
            raise ValueError("External style")
    box = root.get("viewBox", "").replace(",", " ").split()
    def dimension(name, i):
        attr = root.get(name, "").removesuffix("px")
        return float(attr) if re.fullmatch(r"[\d.]+", attr) else float(box[i]) if len(box) == 4 else 0
    w, h = dimension("width", 2), dimension("height", 3)
    if not (0 < w <= 8192 and 0 < h <= 8192 and w*h <= 12000000):
        raise ValueError("Unsupported dimensions")
    root.set("width", str(w))
    root.set("height", str(h))
    return ET.tostring(root, encoding="utf-8"), w, h


def shape(parent, tag, **attrs):
    return ET.SubElement(parent, tag, {k.replace("_", "-"):str(v) for k,v in attrs.items()})


def diagram(source, colors):
    if len(source) > 16000:
        raise ValueError("Large diagram")
    lines = [s.strip() for s in re.split(r"[\n;]", source) if s.strip() and not s.lstrip().startswith("%%")]
    if not 2 <= len(lines) <= 61:
        raise ValueError("Unsupported diagram")
    header = lines.pop(0)
    seq = header == "sequenceDiagram"
    if not seq and not re.fullmatch(r"(?:graph|flowchart)\s+(?:LR|TD|TB|RL|BT)", header):
        raise ValueError("Unsupported diagram")
    names, edges, decisions = {}, [], set()

    def node(token):
        m = re.fullmatch(r'([\w.-]+)(?:\[(.+)\]|\((.+)\)|\{(.+)\})?', token.strip())
        if not m:
            raise ValueError("Unsupported node")
        id_, square, circle, diamond = m.groups()
        if diamond:
            decisions.add(id_)
        label = (square or circle or diamond or names.get(id_, id_)).strip('"')
        if len(label) > 44:
            raise ValueError("Long label")
        names[id_] = label
        return id_

    for line in lines:
        if seq:
            p = re.fullmatch(r"(?:participant|actor)\s+([\w.-]+)(?:\s+as\s+(.+))?", line)
            if p:
                names[p[1]] = p[2] or p[1]
                continue
            m = re.fullmatch(r"([\w.-]+?)\s*(--?>>?)\s*([\w.-]+)\s*:\s*(.{1,80})", line)
            if not m:
                raise ValueError("Unsupported sequence")
            edges.append((node(m[1]), node(m[3]), m[4], m[2].startswith("--")))
        else:
            pieces = re.split(r"\s*(-->|-\.->|==>)\s*(?:\|([^|]{1,28})\|\s*)?", line)
            left = node(pieces[0])
            for i in range(1,len(pieces),3):
                right = node(pieces[i+2])
                edges.append((left, right, pieces[i+1] or "", pieces[i] == "-.->"))
                left = right
    if not edges or len(names) > 24 or len(edges) > 48:
        raise ValueError("Unsupported diagram")
    if any(a == b for a,b,*_ in edges):
        raise ValueError("Self edges are unsupported")

    bg, fg, stroke, fill, accent = colors
    horizontal = seq or header.endswith(("LR", "RL"))
    width = max(112, 30 + max(map(len,names.values())) * 8)
    gap = max([56] + [len(e[2])*7 + 24 for e in edges]) if horizontal else 64
    ranks = {k:i if seq else 0 for i,k in enumerate(names)}
    if not seq:
        for iteration in range(len(names)):
            if not any(ranks[b] <= ranks[a] for a,b,*_ in edges):
                break
            for a,b,*_ in edges:
                ranks[b] = max(ranks[b], ranks[a]+1)
        else:
            raise ValueError("Cycle not supported")
    levels = [[k for k in names if ranks[k] == i] for i in range(max(ranks.values())+1)]
    if header.endswith(("RL","BT")):
        levels.reverse()
    columns = len(levels) if horizontal else max(map(len,levels))
    rows = max(map(len,levels)) if horizontal else len(levels)
    w = columns * width + (columns-1) * (gap if horizontal else 48) + 32
    h = len(edges)*58 + 76 if seq else rows*44 + (rows-1)*(40 if horizontal else gap) + 32
    coords = {}
    for i,level in enumerate(levels):
        for j,k in enumerate(level):
            x = 16 + width/2 + i*(width+gap) if horizontal else w/2 + (j-(len(level)-1)/2)*(width+48)
            y = 38 if seq else h/2 + (j-(len(level)-1)/2)*84 if horizontal else 38+i*(44+gap)
            coords[k] = (x,y)

    svg = ET.Element("svg", xmlns=SVG, width=str(w), height=str(h), viewBox=f"0 0 {w} {h}")
    shape(svg, "rect", width=w, height=h, fill=bg, rx=10)

    def label(x,y,text,color):
        shape(svg, "text", x=x, y=y+5, text_anchor="middle", font_family="Arial, sans-serif",
              font_size=14, fill=color).text = text

    if seq:
        for x,_ in coords.values():
            shape(svg, "line", x1=x, x2=x, y1=60, y2=h-12, stroke=stroke, stroke_dasharray="4 4")
    for i,(a,b,caption,dash) in enumerate(edges):
        x,y = coords[a]
        u,v = coords[b]
        if seq:
            y = v = 102 + i*58
        elif horizontal:
            dx = math.copysign(width/2,u-x)
            x, u = x+dx, u-dx
        else:
            dy = math.copysign(22,v-y)
            y,v = y+dy,v-dy
        shape(svg, "line", x1=x,y1=y,x2=u,y2=v,stroke=accent,stroke_width=1.6,stroke_dasharray="5 4" if dash else "none")
        angle = math.atan2(v-y,u-x)
        points = [f"{u},{v}"] + [f"{u-9*math.cos(angle+d)},{v-9*math.sin(angle+d)}" for d in (-.43,.43)]
        shape(svg, "polygon", points=" ".join(points), fill=accent)
        if caption:
            xx, yy = (x+u)/2, (y+v)/2 - (14 if seq else 0)
            span = len(caption)*7+12
            shape(svg,"rect",x=xx-span/2,y=yy-10,width=span,height=20,fill=bg)
            label(xx,yy,caption,fg)
    for k,(x,y) in coords.items():
        shape(svg,"rect",x=x-width/2,y=y-22,width=width,height=44,rx=20 if k in decisions else 7,
              fill=fill,stroke=accent if k in decisions else stroke)
        label(x,y,names[k],fg)
    return ET.tostring(svg,encoding="unicode")


def cache_svg(cache, raw):
    data,w,h = svg_source(raw)
    return cache_image(cache,data,"svg",w,h)


def cache_image(cache,data,kind,w,h):
    name = sha256(data).hexdigest()+"."+kind
    if not cache.exists():
        cache.mkdir(mode=0o700,parents=True,exist_ok=True)
    if cache.is_symlink() or (cache/name).is_symlink():
        raise ValueError("Invalid cache")
    if not (cache/name).exists():
        with tempfile.NamedTemporaryFile(dir=cache,delete=False) as out:
            out.write(data)
        os.replace(out.name, cache/name)
    else:
        os.utime(cache/name, None, follow_symlinks=False)
    recent=sorted((f for f in cache.iterdir() if re.fullmatch(r"[a-f0-9]{64}\.(svg|png|jpg)",f.name)
                   and f.name!=name),key=lambda p:p.lstat().st_mtime,reverse=True)
    for stale in recent[95:]:
        stale.unlink(missing_ok=True)
    return {"asset":"data/markr-images/"+name,"width":w,"height":h}


def image_preview(cache, data):
    if data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16]==b"IHDR" and len(data)>=33 and b"acTL" not in data:
        kind="png"
        w,h=int.from_bytes(data[16:20],"big"),int.from_bytes(data[20:24],"big")
    elif data.startswith(b"\xff\xd8"):
        kind="jpg"
        i=2
        while i+9<len(data) and data[i]==255:
            size=int.from_bytes(data[i+2:i+4],"big")
            if size<2 or i+size+2>len(data):
                raise ValueError("Invalid JPEG.")
            if data[i+1] in (192,193,194):
                h,w=int.from_bytes(data[i+5:i+7],"big"),int.from_bytes(data[i+7:i+9],"big")
                break
            i+=size+2
        else:
            raise ValueError("Unsupported JPEG.")
    else:
        try:
            return cache_svg(cache,data.decode("utf-8"))
        except (ET.ParseError, RecursionError, OverflowError) as err:
            raise ValueError("Invalid SVG.") from err
    if not (0<w<=8192 and 0<h<=8192 and w*h<=12000000):
        raise ValueError("Image too large.")
    return cache_image(cache,data,kind,w,h)


def figures(text):
    fence = None
    start = offset = count = 0
    for line in text.splitlines(True):
        end = offset + len(line)
        s = line.rstrip("\r\n")
        if fence:
            if re.fullmatch(r" {0,3}" + fence[0] + "{"+str(len(fence))+r",}\s*",s):
                if kind in ("mermaid","svg"):
                    yield start,end,kind,text[body:offset]
                    count += 1
                fence = None
        else:
            m = re.fullmatch(r" {0,3}(\x60{3,}|~{3,})\s*([^ \t]*).*",s)
            if m:
                fence,kind,start,body = m[1],m[2].lower(),offset,end
            else:
                media = re.fullmatch(r' {0,3}!\[[^\]]*\]\(\s*<?([^()<>\r\n]+?\.svg)>?(?:\s+"[^"]*")?\s*\)\s*',s,re.I)
                html = re.fullmatch(r''' *<img\s+[^>]*?\bsrc=["']([^"']+\.svg)["'][^>]*>\s*''',s,re.I)
                if media or html:
                    yield offset,end,"image",(media or html)[1]
                    count += 1
                elif re.fullmatch(r" *<svg\b.*</svg>\s*",s):
                    yield offset,end,"svg",s
                    count += 1
        if count >= MAX_FIGURES:
            break
        offset = end


def render(text, folder, root, cache, palette, read_file):
    result, last, offset = [], 0, 0
    for start,end,kind,raw in figures(text):
        # Herdr's source offsets count UTF-16 code units, not Python code points.
        offset += len(text[last:start].encode("utf-16-le"))//2
        item = {"start":offset,"kind":kind}
        offset += len(text[start:end].encode("utf-16-le"))//2
        item["end"],last = offset,end
        try:
            if kind == "mermaid":
                raw = diagram(raw,palette)
            elif kind == "image":
                name = unquote(raw)
                if ":" in name or "\\" in name or Path(name).is_absolute():
                    raise ValueError("Non-local asset")
                path = Path(os.path.abspath(folder/name))
                raw = read_file(root,str(path.relative_to(root)))
            item.update(cache_svg(cache,raw))
        except (ET.ParseError, OSError, ValueError, RecursionError, OverflowError):
            item["error"] = "Unsupported Mermaid syntax. Showing source." if kind=="mermaid" else "Cannot safely preview this SVG."
        result.append(item)
    return result
