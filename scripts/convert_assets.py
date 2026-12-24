"""
Offline asset pipeline for Pirates Wars.
Converts FreeSample/*.fbx -> public/assets/models/*.glb (normalized meters, pivot at waterline/base, bow -> +Z)
and FreeSample/Textures/*.png (4096x4096) -> public/assets/textures/*.webp (2048x2048 optimized).
Also emits public/assets/manifest.json with exact bounding dimensions and material mappings.
"""

import glob
import json
import math
import os
import struct
import zlib
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "FreeSample")
SRC_TEX_DIR = os.path.join(SRC_DIR, "Textures")
OUT_MODELS_DIR = os.path.join(ROOT, "public", "assets", "models")
OUT_TEX_DIR = os.path.join(ROOT, "public", "assets", "textures")
MANIFEST_PATH = os.path.join(ROOT, "public", "assets", "manifest.json")

SCALE = 0.01  # FBX cm -> meters
TEX_TARGET_SIZE = 2048

MATERIAL_TO_TEXTURE = {
    "M_Boat": "T_Boat_diffuse.webp",
    "M_Buildings": "T_Buildings_diffuse.webp",
    "M_PropsA": "T_PropsA_diffuse.webp",
    "M_PropsB": "T_PropsB_diffuse.webp",
}


def parse_fbx(path: str):
    with open(path, "rb") as f:
        data = f.read()
    version = struct.unpack_from("<I", data, 23)[0]
    is64 = version >= 7500
    pos = 27

    def read_node(p: int):
        if is64:
            end_offset, num_props, prop_len = struct.unpack_from("<QQQ", data, p)
            p += 24
        else:
            end_offset, num_props, prop_len = struct.unpack_from("<III", data, p)
            p += 12
        name_len = data[p]
        p += 1
        name = data[p : p + name_len].decode("ascii", errors="replace")
        p += name_len
        if end_offset == 0:
            return None, p
        props = []
        prop_end = p + prop_len
        for _ in range(num_props):
            tc = chr(data[p])
            p += 1
            if tc == "Y":
                props.append(struct.unpack_from("<h", data, p)[0])
                p += 2
            elif tc == "C":
                props.append(data[p])
                p += 1
            elif tc == "I":
                props.append(struct.unpack_from("<i", data, p)[0])
                p += 4
            elif tc == "F":
                props.append(struct.unpack_from("<f", data, p)[0])
                p += 4
            elif tc == "D":
                props.append(struct.unpack_from("<d", data, p)[0])
                p += 8
            elif tc == "L":
                props.append(struct.unpack_from("<q", data, p)[0])
                p += 8
            elif tc in "SR":
                l = struct.unpack_from("<I", data, p)[0]
                p += 4
                raw = data[p : p + l]
                p += l
                props.append(raw.decode("utf-8", errors="replace") if tc == "S" else raw)
            elif tc in "fdilb":
                arr_len, enc, comp_len = struct.unpack_from("<III", data, p)
                p += 12
                raw = data[p : p + comp_len]
                p += comp_len
                if enc == 1:
                    raw = zlib.decompress(raw)
                props.append((tc, arr_len, raw))
            else:
                p = prop_end
                break
        children = []
        null_size = 25 if is64 else 13
        while p < end_offset:
            if end_offset - p == null_size and all(b == 0 for b in data[p:end_offset]):
                p = end_offset
                break
            ch, p = read_node(p)
            if ch is None:
                break
            children.append(ch)
        return (name, props, children), end_offset

    roots = []
    null_size = 25 if is64 else 13
    while pos < len(data) - null_size:
        node, pos = read_node(pos)
        if node is None:
            break
        roots.append(node)
    return roots


def find_nodes(nodes, target_name):
    for n in nodes:
        if n[0] == target_name:
            yield n
        yield from find_nodes(n[2], target_name)


def unpack_array(arr_tuple):
    tc, arr_len, raw = arr_tuple
    return struct.unpack(f"<{arr_len}{tc}", raw)


def build_glb(mesh_name: str, material_name: str, positions, normals, uvs, indices):
    pos_bytes = struct.pack(f"<{len(positions)}f", *positions)
    norm_bytes = struct.pack(f"<{len(normals)}f", *normals)
    uv_bytes = struct.pack(f"<{len(uvs)}f", *uvs)

    vert_count = len(positions) // 3
    use_u32 = vert_count > 65535
    idx_fmt = "I" if use_u32 else "H"
    idx_comp_type = 5125 if use_u32 else 5123
    idx_bytes = struct.pack(f"<{len(indices)}{idx_fmt}", *indices)

    def pad4(b: bytes) -> bytes:
        rem = len(b) % 4
        return b if rem == 0 else b + b"\x00" * (4 - rem)

    chunks = [pad4(pos_bytes), pad4(norm_bytes), pad4(uv_bytes), pad4(idx_bytes)]
    offsets = []
    cur = 0
    for c in chunks:
        offsets.append(cur)
        cur += len(c)
    bin_blob = b"".join(chunks)

    xs = positions[0::3]
    ys = positions[1::3]
    zs = positions[2::3]
    pos_min = [min(xs), min(ys), min(zs)]
    pos_max = [max(xs), max(ys), max(zs)]

    gltf = {
        "asset": {"version": "2.0", "generator": "PiratesWars FBX-to-GLB Pipeline"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": mesh_name, "mesh": 0}],
        "materials": [
            {
                "name": material_name,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.85,
                },
            }
        ],
        "meshes": [
            {
                "name": mesh_name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": 0,
                            "NORMAL": 1,
                            "TEXCOORD_0": 2,
                        },
                        "indices": 3,
                        "material": 0,
                        "mode": 4,
                    }
                ],
            }
        ],
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": offsets[0], "byteLength": len(pos_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": offsets[1], "byteLength": len(norm_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": offsets[2], "byteLength": len(uv_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": offsets[3], "byteLength": len(idx_bytes), "target": 34963},
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": vert_count,
                "type": "VEC3",
                "min": pos_min,
                "max": pos_max,
            },
            {
                "bufferView": 1,
                "componentType": 5126,
                "count": vert_count,
                "type": "VEC3",
            },
            {
                "bufferView": 2,
                "componentType": 5126,
                "count": vert_count,
                "type": "VEC2",
            },
            {
                "bufferView": 3,
                "componentType": idx_comp_type,
                "count": len(indices),
                "type": "SCALAR",
                "min": [min(indices)],
                "max": [max(indices)],
            },
        ],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "
    while len(bin_blob) % 4 != 0:
        bin_blob += b"\x00"

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(bin_blob), 0x004E4942) + bin_blob
    return header + json_chunk + bin_chunk, pos_min, pos_max


def convert_fbx_to_glb(fbx_path: str, out_path: str):
    mesh_name = os.path.splitext(os.path.basename(fbx_path))[0]
    roots = parse_fbx(fbx_path)

    geo_trans = [0.0, 0.0, 0.0]
    for model in find_nodes(roots, "Model"):
        for p in find_nodes([model], "P"):
            if p[1] and p[1][0] == "GeometricTranslation":
                geo_trans = [float(p[1][4]), float(p[1][5]), float(p[1][6])]

    material_name = "M_PropsB"
    for mat in find_nodes(roots, "Material"):
        if len(mat[1]) >= 2 and isinstance(mat[1][1], str):
            material_name = mat[1][1].split("\x00")[0]
            break

    geom = next(find_nodes(roots, "Geometry"))
    raw_verts = None
    raw_poly_idx = None
    raw_normals = None
    raw_uvs = None
    raw_uv_idx = None

    for ch in geom[2]:
        if ch[0] == "Vertices":
            raw_verts = unpack_array(ch[1][0])
        elif ch[0] == "PolygonVertexIndex":
            raw_poly_idx = unpack_array(ch[1][0])
        elif ch[0] == "LayerElementNormal":
            for sc in ch[2]:
                if sc[0] == "Normals":
                    raw_normals = unpack_array(sc[1][0])
        elif ch[0] == "LayerElementUV":
            for sc in ch[2]:
                if sc[0] == "UV":
                    raw_uvs = unpack_array(sc[1][0])
                elif sc[0] == "UVIndex":
                    raw_uv_idx = unpack_array(sc[1][0])

    gx, gy, gz = geo_trans

    # Transform raw FBX vertices with GeometricTranslation + PreRotation(-90, 0, 0) + scale(0.01)
    # R_x(-90 deg): (x, y, z) -> (x, z, -y)  (determinant = +1, preserves winding)
    def xform_pos(vi: int):
        vx = raw_verts[vi * 3] + gx
        vy = raw_verts[vi * 3 + 1] + gy
        vz = raw_verts[vi * 3 + 2] + gz
        return (vx * SCALE, vz * SCALE, -vy * SCALE)

    def xform_norm(pvi: int):
        nx = raw_normals[pvi * 3]
        ny = raw_normals[pvi * 3 + 1]
        nz = raw_normals[pvi * 3 + 2]
        rx, ry, rz = nx, nz, -ny
        mag = math.sqrt(rx * rx + ry * ry + rz * rz)
        if mag > 1e-8:
            rx /= mag
            ry /= mag
            rz /= mag
        else:
            rx, ry, rz = 0.0, 1.0, 0.0
        return (rx, ry, rz)

    def get_uv(pvi: int):
        ui = raw_uv_idx[pvi]
        u = raw_uvs[ui * 2]
        v = 1.0 - raw_uvs[ui * 2 + 1]  # Flip V for glTF 2.0 top-left origin
        return (u, v)

    # Extract polygons and fan-triangulate (handles both triangles and quads/ngons safely)
    vert_map = {}
    out_pos = []
    out_norm = []
    out_uv = []
    out_indices = []

    def add_vertex(vi: int, pvi: int) -> int:
        px, py, pz = xform_pos(vi)
        nx, ny, nz = xform_norm(pvi)
        u, v = get_uv(pvi)
        key = (
            round(px, 5),
            round(py, 5),
            round(pz, 5),
            round(nx, 4),
            round(ny, 4),
            round(nz, 4),
            round(u, 6),
            round(v, 6),
        )
        idx = vert_map.get(key)
        if idx is None:
            idx = len(out_pos) // 3
            vert_map[key] = idx
            out_pos.extend((px, py, pz))
            out_norm.extend((nx, ny, nz))
            out_uv.extend((u, v))
        return idx

    poly = []
    for pvi, raw_idx in enumerate(raw_poly_idx):
        if raw_idx < 0:
            vi = ~raw_idx  # bitwise NOT restores last vertex index of polygon
            poly.append((vi, pvi))
            # Fan-triangulate polygon
            v0 = add_vertex(*poly[0])
            for k in range(1, len(poly) - 1):
                v1 = add_vertex(*poly[k])
                v2 = add_vertex(*poly[k + 1])
                out_indices.extend((v0, v1, v2))
            poly = []
        else:
            poly.append((raw_idx, pvi))

    glb_bytes, pos_min, pos_max = build_glb(mesh_name, material_name, out_pos, out_norm, out_uv, out_indices)
    with open(out_path, "wb") as f:
        f.write(glb_bytes)

    size = [round(pos_max[i] - pos_min[i], 3) for i in range(3)]
    return {
        "file": f"models/{mesh_name}.glb",
        "material": material_name,
        "texture": MATERIAL_TO_TEXTURE.get(material_name, "T_PropsB_diffuse.webp"),
        "vertices": len(out_pos) // 3,
        "triangles": len(out_indices) // 3,
        "size": {"x": size[0], "y": size[1], "z": size[2]},
        "min": [round(x, 3) for x in pos_min],
        "max": [round(x, 3) for x in pos_max],
        "bytes": len(glb_bytes),
    }


def convert_textures():
    os.makedirs(OUT_TEX_DIR, exist_ok=True)
    tex_info = {}
    for png_path in sorted(glob.glob(os.path.join(SRC_TEX_DIR, "*.png"))):
        base = os.path.splitext(os.path.basename(png_path))[0]
        out_name = f"{base}.webp"
        out_path = os.path.join(OUT_TEX_DIR, out_name)
        src_size = os.path.getsize(png_path)
        with Image.open(png_path) as img:
            if img.width > TEX_TARGET_SIZE or img.height > TEX_TARGET_SIZE:
                img = img.resize((TEX_TARGET_SIZE, TEX_TARGET_SIZE), Image.Resampling.BOX)
            img.save(out_path, format="WEBP", quality=90, method=4)
        dst_size = os.path.getsize(out_path)
        tex_info[out_name] = {
            "srcMB": round(src_size / (1024 * 1024), 2),
            "dstKB": round(dst_size / 1024, 1),
            "resolution": TEX_TARGET_SIZE,
        }
        print(f"  [TEX] {os.path.basename(png_path)} ({src_size/1e6:.2f} MB) -> {out_name} ({dst_size/1e3:.1f} KB)")
    return tex_info


def main():
    os.makedirs(OUT_MODELS_DIR, exist_ok=True)
    print("Converting textures (4K PNG -> 2K WebP)...")
    textures = convert_textures()

    print("Converting FBX models -> normalized GLB...")
    models = {}
    total_glb = 0
    for fbx_path in sorted(glob.glob(os.path.join(SRC_DIR, "*.fbx"))):
        name = os.path.splitext(os.path.basename(fbx_path))[0]
        out_path = os.path.join(OUT_MODELS_DIR, f"{name}.glb")
        info = convert_fbx_to_glb(fbx_path, out_path)
        models[name] = info
        total_glb += info["bytes"]
        print(
            f"  [GLB] {name:12s} | {info['triangles']:5d} tris | "
            f"size=({info['size']['x']:.2f}, {info['size']['y']:.2f}, {info['size']['z']:.2f})m | "
            f"min={info['min']} | {info['bytes']/1024:.1f} KB"
        )

    manifest = {
        "materials": MATERIAL_TO_TEXTURE,
        "textures": textures,
        "models": models,
    }
    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"Done! Total GLB size: {total_glb/1024:.1f} KB. Manifest written to {MANIFEST_PATH}")


if __name__ == "__main__":
    main()
