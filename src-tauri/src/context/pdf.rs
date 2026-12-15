//! Minimal PDF writer: one JPEG image per A4 page, streamed to disk page by
//! page so large batches don't sit in memory.

use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

const A4: (f64, f64) = (595.28, 841.89);
const MARGIN: f64 = 24.0;

pub struct PdfWriter {
    out: CountingWriter<BufWriter<File>>,
    /// Byte offset of each object, indexed by object number - 1.
    offsets: Vec<u64>,
    pages: Vec<u32>,
}

impl PdfWriter {
    pub fn create(path: &Path) -> io::Result<Self> {
        let mut out = CountingWriter { inner: BufWriter::new(File::create(path)?), count: 0 };
        out.write_all(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")?;
        // Objects 1 (catalog) and 2 (page tree) are written last.
        Ok(Self { out, offsets: vec![0, 0], pages: Vec::new() })
    }

    fn begin(&mut self) -> io::Result<u32> {
        self.offsets.push(self.out.count);
        let id = self.offsets.len() as u32;
        write!(self.out, "{id} 0 obj\n")?;
        Ok(id)
    }

    fn begin_fixed(&mut self, id: u32) -> io::Result<()> {
        self.offsets[(id - 1) as usize] = self.out.count;
        write!(self.out, "{id} 0 obj\n")
    }

    /// Add a page showing a baseline JPEG of `width`×`height` pixels.
    pub fn add_jpeg_page(&mut self, jpeg: &[u8], width: u32, height: u32) -> io::Result<()> {
        let (w, h) = (f64::from(width), f64::from(height));
        let (pw, ph) = if w > h { (A4.1, A4.0) } else { A4 };
        // Fit inside the margins; never enlarge past 1px = 1pt.
        let scale = ((pw - 2.0 * MARGIN) / w).min((ph - 2.0 * MARGIN) / h).min(1.0);
        let (dw, dh) = (w * scale, h * scale);
        let (x, y) = ((pw - dw) / 2.0, (ph - dh) / 2.0);

        let image = self.begin()?;
        write!(
            self.out,
            "<< /Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceRGB \
             /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            jpeg.len()
        )?;
        self.out.write_all(jpeg)?;
        self.out.write_all(b"\nendstream\nendobj\n")?;

        let content = format!("q {dw:.2} 0 0 {dh:.2} {x:.2} {y:.2} cm /Im0 Do Q");
        let contents = self.begin()?;
        write!(self.out, "<< /Length {} >>\nstream\n{content}\nendstream\nendobj\n", content.len())?;

        let page = self.begin()?;
        write!(
            self.out,
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.2} {ph:.2}] \
             /Resources << /XObject << /Im0 {image} 0 R >> >> /Contents {contents} 0 R >>\nendobj\n"
        )?;
        self.pages.push(page);
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<()> {
        self.begin_fixed(2)?;
        let kids: Vec<String> = self.pages.iter().map(|p| format!("{p} 0 R")).collect();
        write!(self.out, "<< /Type /Pages /Kids [{}] /Count {} >>\nendobj\n", kids.join(" "), self.pages.len())?;
        self.begin_fixed(1)?;
        self.out.write_all(b"<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")?;

        let xref = self.out.count;
        write!(self.out, "xref\n0 {}\n0000000000 65535 f \n", self.offsets.len() + 1)?;
        for offset in &self.offsets {
            write!(self.out, "{offset:010} 00000 n \n")?;
        }
        write!(self.out, "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", self.offsets.len() + 1)?;
        self.out.flush()
    }
}

struct CountingWriter<W: Write> {
    inner: W,
    count: u64,
}

impl<W: Write> Write for CountingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.count += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_well_formed_pdf() {
        let dir = std::env::temp_dir().join(format!("devclip-pdf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.pdf");
        let mut jpeg = Vec::new();
        image::RgbImage::from_pixel(40, 20, image::Rgb([200, 30, 30]))
            .write_to(&mut std::io::Cursor::new(&mut jpeg), image::ImageFormat::Jpeg)
            .unwrap();
        let mut pdf = PdfWriter::create(&path).unwrap();
        pdf.add_jpeg_page(&jpeg, 40, 20).unwrap();
        pdf.add_jpeg_page(&jpeg, 40, 20).unwrap();
        pdf.finish().unwrap();

        // Work on raw bytes: the file holds binary JPEG data.
        let bytes = std::fs::read(&path).unwrap();
        let find = |needle: &[u8]| bytes.windows(needle.len()).rposition(|w| w == needle);
        assert!(bytes.starts_with(b"%PDF-1.4"));
        assert!(find(b"/Count 2").is_some());
        let sx = find(b"startxref\n").unwrap() + 10;
        let xref_at: usize = String::from_utf8_lossy(&bytes[sx..]).lines().next().unwrap().parse().unwrap();
        let table = String::from_utf8_lossy(&bytes[xref_at..]).into_owned();
        assert!(table.starts_with("xref\n0 9\n"));
        // Every xref offset must point at "N 0 obj".
        for (i, entry) in table.lines().skip(3).take(8).enumerate() {
            let offset: usize = entry[..10].parse().unwrap();
            assert!(bytes[offset..].starts_with(format!("{} 0 obj", i + 1).as_bytes()), "object {} misplaced", i + 1);
        }
        std::fs::remove_dir_all(&dir).ok();
    }
}
