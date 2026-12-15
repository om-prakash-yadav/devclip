//! Image clips: RGBA ⇄ PNG conversion and thumbnail generation.

use std::io::Cursor;

/// Bounding box for list/bar previews, in pixels.
pub const THUMB_MAX_W: u32 = 160;
pub const THUMB_MAX_H: u32 = 96;
/// Skip absurdly large images (e.g. 8K screenshots of multi-monitor setups are fine; 100 MP is not).
pub const MAX_IMAGE_PIXELS: u64 = 40_000_000;

pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if rgba.len() as u64 != u64::from(width) * u64::from(height) * 4 {
        return Err(format!("RGBA buffer size does not match {width}×{height}"));
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(rgba).map_err(|e| e.to_string())?;
        writer.finish().map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// Decode a PNG produced by [`encode_png`] back to RGBA8.
pub fn decode_png(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let decoder = png::Decoder::new(Cursor::new(bytes));
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let size = reader.output_buffer_size().ok_or("PNG too large")?;
    let mut buf = vec![0; size];
    let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
    if info.color_type != png::ColorType::Rgba || info.bit_depth != png::BitDepth::Eight {
        return Err(format!("unsupported PNG format {:?}/{:?}", info.color_type, info.bit_depth));
    }
    buf.truncate(info.buffer_size());
    Ok((info.width, info.height, buf))
}

/// Downscale to fit within `max_w`×`max_h` using box averaging (never upscales).
pub fn thumbnail(width: u32, height: u32, rgba: &[u8], max_w: u32, max_h: u32) -> (u32, u32, Vec<u8>) {
    let scale = (f64::from(max_w) / f64::from(width)).min(f64::from(max_h) / f64::from(height)).min(1.0);
    let tw = ((f64::from(width) * scale).round() as u32).max(1);
    let th = ((f64::from(height) * scale).round() as u32).max(1);
    let mut out = vec![0u8; (tw * th * 4) as usize];
    for ty in 0..th {
        let y0 = ty * height / th;
        let y1 = ((ty + 1) * height / th).max(y0 + 1);
        for tx in 0..tw {
            let x0 = tx * width / tw;
            let x1 = ((tx + 1) * width / tw).max(x0 + 1);
            let mut sum = [0u64; 4];
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = ((y * width + x) * 4) as usize;
                    for c in 0..4 {
                        sum[c] += u64::from(rgba[i + c]);
                    }
                }
            }
            let n = u64::from((y1 - y0) * (x1 - x0));
            let o = ((ty * tw + tx) * 4) as usize;
            for c in 0..4 {
                out[o + c] = (sum[c] / n) as u8;
            }
        }
    }
    (tw, th, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_roundtrip() {
        let rgba: Vec<u8> = (0..4 * 3 * 4).map(|i| i as u8).collect();
        let png = encode_png(4, 3, &rgba).expect("encode");
        assert_eq!(decode_png(&png).expect("decode"), (4, 3, rgba));
        assert!(encode_png(5, 5, &[0; 4]).is_err());
    }

    #[test]
    fn thumbnail_fits_box_and_averages() {
        // 4×2 image: left half black, right half white.
        let mut rgba = Vec::new();
        for _y in 0..2 {
            for x in 0..4 {
                let v = if x < 2 { 0 } else { 255 };
                rgba.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let (w, h, out) = thumbnail(4, 2, &rgba, 2, 2);
        assert_eq!((w, h), (2, 1));
        assert_eq!(out, vec![0, 0, 0, 255, 255, 255, 255, 255]);
        // Never upscales.
        assert_eq!(thumbnail(4, 2, &rgba, 100, 100).0, 4);
    }
}
