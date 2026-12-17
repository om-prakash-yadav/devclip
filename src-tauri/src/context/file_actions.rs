//! Quick actions on files selected in File Explorer. Outputs are written
//! next to the originals and never overwrite an existing file.

use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbImage};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;

use super::pdf::PdfWriter;

const JPEG_QUALITY: u8 = 90;
pub const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "bmp", "gif", "webp", "tif", "tiff", "ico", "tga", "qoi", "pam", "ppm",
    "pgm", "pbm", "pnm", "ff", "hdr", "exr",
];

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileAction {
    Export { format: String, percent: u32 },
    ToPdf,
    Zip,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionOutcome {
    pub message: String,
    pub outputs: Vec<String>,
}

pub fn is_image(path: &Path) -> bool {
    path.extension()
        .map(|e| IMAGE_EXTENSIONS.contains(&e.to_string_lossy().to_lowercase().as_str()))
        .unwrap_or(false)
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// `dir/stem.ext`, or `dir/stem (2).ext`, `(3)`… if taken.
pub fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let candidate = dir.join(format!("{stem}.{ext}"));
    if !candidate.exists() {
        return candidate;
    }
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}).{ext}")))
        .find(|p| !p.exists())
        .expect("unbounded range always finds a free name")
}

fn parts(path: &Path) -> Result<(PathBuf, String), String> {
    let dir = path.parent().ok_or("file has no folder")?.to_path_buf();
    let stem = path
        .file_stem()
        .ok_or("file has no name")?
        .to_string_lossy()
        .into_owned();
    Ok((dir, stem))
}

fn open_image(path: &Path) -> Result<DynamicImage, String> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut decoder = ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| format!("{name}: {e}"))?
        .into_decoder()
        .map_err(|e| format!("{name}: {e}"))?;
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| format!("{name}: {e}"))?;
    if let Some(orientation) = orientation {
        img.apply_orientation(orientation);
    }
    Ok(img)
}

/// Drop alpha by compositing onto white (JPEG/PDF have no transparency).
fn flatten(img: &DynamicImage) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let rgba = img.to_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let blend =
            |c: u8| ((u16::from(c) * u16::from(a) + 255 * (255 - u16::from(a))) / 255) as u8;
        image::Rgb([blend(r), blend(g), blend(b)])
    })
}

fn write_jpeg(img: &DynamicImage, out: &mut impl io::Write) -> Result<(), String> {
    let rgb = flatten(img);
    JpegEncoder::new_with_quality(out, JPEG_QUALITY)
        .encode_image(&rgb)
        .map_err(|e| e.to_string())
}

fn save(img: &DynamicImage, path: &Path, format: ImageFormat) -> Result<(), String> {
    let file =
        File::create_new(path).map_err(|e| format!("could not create {}: {e}", path.display()))?;
    let mut out = BufWriter::new(file);
    let result = match format {
        ImageFormat::Jpeg => write_jpeg(img, &mut out),
        ImageFormat::Farbfeld => DynamicImage::ImageRgba16(img.to_rgba16())
            .write_to(&mut out, format)
            .map_err(|e| e.to_string()),
        ImageFormat::OpenExr => DynamicImage::ImageRgba32F(img.to_rgba32f())
            .write_to(&mut out, format)
            .map_err(|e| e.to_string()),
        ImageFormat::Hdr => DynamicImage::ImageRgb32F(img.to_rgb32f())
            .write_to(&mut out, format)
            .map_err(|e| e.to_string()),
        ImageFormat::Png | ImageFormat::Tiff | ImageFormat::Pnm
            if !matches!(
                img,
                DynamicImage::ImageRgb32F(_) | DynamicImage::ImageRgba32F(_)
            ) =>
        {
            img.write_to(&mut out, format).map_err(|e| e.to_string())
        }
        _ => DynamicImage::ImageRgba8(img.to_rgba8())
            .write_to(&mut out, format)
            .map_err(|e| e.to_string()),
    }
    .and_then(|_| out.flush().map_err(|e| e.to_string()));
    if result.is_err() {
        drop(out);
        let _ = std::fs::remove_file(path);
    }
    result
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

pub fn run(action: FileAction, paths: &[PathBuf]) -> Result<ActionOutcome, String> {
    if paths.is_empty() {
        return Err("Nothing selected".into());
    }
    if let Some(missing) = paths.iter().find(|p| !p.is_absolute() || !p.exists()) {
        return Err(format!("{} no longer exists", missing.display()));
    }
    match action {
        FileAction::Export { format, percent } => export(paths, &format, percent),
        FileAction::ToPdf => to_pdf(paths),
        FileAction::Zip => zip(paths),
    }
}

fn images(paths: &[PathBuf]) -> Result<Vec<&PathBuf>, String> {
    let images: Vec<&PathBuf> = paths.iter().filter(|p| is_image(p)).collect();
    if images.is_empty() {
        return Err("Select one or more images".into());
    }
    Ok(images)
}

#[tauri::command]
pub async fn image_preview(path: PathBuf) -> Result<(u32, u32, String), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        if !path.is_absolute() || !is_image(&path) {
            return Err("Select an image".into());
        }
        let img = open_image(&path)?;
        let mut bytes = io::Cursor::new(Vec::new());
        img.thumbnail(600, 440)
            .write_to(&mut bytes, ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        Ok((
            img.width(),
            img.height(),
            base64::engine::general_purpose::STANDARD.encode(bytes.into_inner()),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

const OUTPUTS: &[&str] = &[
    "png", "jpg", "webp", "avif", "bmp", "gif", "tiff", "ico", "tga", "qoi", "pam", "ff", "hdr",
    "exr",
];

fn export(paths: &[PathBuf], target: &str, percent: u32) -> Result<ActionOutcome, String> {
    if !(1..=400).contains(&percent) || (target != "original" && !OUTPUTS.contains(&target)) {
        return Err("Unsupported format or scale".into());
    }
    let mut outputs = Vec::new();
    for path in images(paths)? {
        let source = ext_of(path);
        let ext = if target == "original" {
            match source.as_str() {
                "jpeg" => "jpg",
                "tif" => "tiff",
                "ppm" | "pgm" | "pbm" | "pnm" => "pam",
                other => other,
            }
        } else {
            target
        };
        let format = ImageFormat::from_extension(ext).ok_or("Unsupported format")?;
        if percent == 100 && ImageFormat::from_extension(&source) == Some(format) {
            continue;
        }
        let img = open_image(path)?;
        let scale = |v: u32| ((u64::from(v) * u64::from(percent) + 50) / 100).max(1);
        let (w, h) = (scale(img.width()), scale(img.height()));
        let limit = if format == ImageFormat::Ico {
            256
        } else {
            65535
        };
        if w > limit || h > limit || w * h > 64_000_000 {
            return Err(format!(
                "Reduce the scale. Maximum side {limit} px and 64 megapixels. {} saved.",
                outputs.len()
            ));
        }
        let img = if percent == 100 {
            img
        } else {
            img.resize_exact(w as u32, h as u32, FilterType::Lanczos3)
        };
        let (dir, mut stem) = parts(path)?;
        if percent != 100 {
            stem.push_str(&format!(" ({percent}%)"));
        }
        let out = unique_path(&dir, &stem, ext);
        save(&img, &out, format).map_err(|e| format!("{} saved. {stem}: {e}", outputs.len()))?;
        outputs.push(out.display().to_string());
    }
    if outputs.is_empty() {
        return Err("Choose another format or change the size.".into());
    }
    Ok(ActionOutcome {
        message: format!("Saved {}", plural(outputs.len(), "image", "images")),
        outputs,
    })
}

fn to_pdf(paths: &[PathBuf]) -> Result<ActionOutcome, String> {
    let mut images = images(paths)?;
    images.sort_by_key(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    let (dir, stem) = parts(images[0])?;
    let name = if images.len() == 1 {
        stem
    } else {
        format!("{stem} (+{})", images.len() - 1)
    };
    let out = unique_path(&dir, &name, "pdf");

    let result = (|| {
        let mut pdf = PdfWriter::create(&out).map_err(|e| e.to_string())?;
        for path in &images {
            let img = open_image(path)?;
            let mut jpeg = Vec::new();
            write_jpeg(&img, &mut jpeg)?;
            pdf.add_jpeg_page(&jpeg, img.width(), img.height())
                .map_err(|e| e.to_string())?;
        }
        pdf.finish().map_err(|e| e.to_string())
    })();
    if let Err(err) = result {
        let _ = std::fs::remove_file(&out);
        return Err(err);
    }
    Ok(ActionOutcome {
        message: format!("Created PDF with {}", plural(images.len(), "page", "pages")),
        outputs: vec![out.display().to_string()],
    })
}

fn zip(paths: &[PathBuf]) -> Result<ActionOutcome, String> {
    let first = &paths[0];
    let (dir, stem) = parts(first)?;
    let name = if paths.len() == 1 {
        if first.is_dir() {
            first
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(stem)
        } else {
            stem
        }
    } else {
        dir.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Archive".into())
    };
    let out = unique_path(&dir, &name, "zip");

    let result = (|| -> Result<usize, String> {
        let file =
            File::create(&out).map_err(|e| format!("could not create {}: {e}", out.display()))?;
        let mut zip = zip::ZipWriter::new(BufWriter::new(file));
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(true);
        let mut files = 0;
        for path in paths {
            let base = path.parent().unwrap_or(Path::new(""));
            add_to_zip(&mut zip, path, base, options, &out, &mut files)?;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(files)
    })();
    match result {
        Ok(files) => Ok(ActionOutcome {
            message: format!(
                "Compressed {} into {}",
                plural(files, "file", "files"),
                out.file_name().unwrap_or_default().to_string_lossy()
            ),
            outputs: vec![out.display().to_string()],
        }),
        Err(err) => {
            let _ = std::fs::remove_file(&out);
            Err(err)
        }
    }
}

fn add_to_zip<W: io::Write + io::Seek>(
    zip: &mut zip::ZipWriter<W>,
    path: &Path,
    base: &Path,
    options: SimpleFileOptions,
    archive: &Path,
    files: &mut usize,
) -> Result<(), String> {
    if path == archive {
        return Ok(()); // don't zip the zip being written
    }
    let meta = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() {
        return Ok(());
    }
    let rel = path
        .strip_prefix(base)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    if meta.is_dir() {
        zip.add_directory(format!("{rel}/"), options)
            .map_err(|e| e.to_string())?;
        let mut entries: Vec<_> = std::fs::read_dir(path)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .collect();
        entries.sort();
        for entry in entries {
            add_to_zip(zip, &entry, base, options, archive, files)?;
        }
    } else {
        zip.start_file(rel, options).map_err(|e| e.to_string())?;
        let mut src = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
        io::copy(&mut src, zip).map_err(|e| e.to_string())?;
        *files += 1;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("devclip-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn export_formats_and_scaling() {
        let dir = temp_dir("export");
        let src = dir.join("sample.png");
        image::RgbaImage::from_pixel(10, 8, image::Rgba([20, 60, 140, 180]))
            .save(&src)
            .unwrap();
        for ext in OUTPUTS {
            let result = export(std::slice::from_ref(&src), ext, 150)
                .unwrap_or_else(|e| panic!("{ext}: {e}"));
            let output = &result.outputs[0];
            assert!(std::fs::metadata(output).unwrap().len() > 0);
            if *ext != "avif" {
                assert_eq!(image::image_dimensions(output).unwrap(), (15, 12), "{ext}");
            }
        }
        assert!(export(std::slice::from_ref(&src), "png", 0).is_err());
        assert!(export(std::slice::from_ref(&src), "../bad", 100).is_err());
        assert_eq!(image::image_dimensions(src).unwrap(), (10, 8));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn converts_resizes_pdfs_and_zips() {
        let dir = temp_dir("actions");
        let a = dir.join("a.png");
        let b = dir.join("b.jpg");
        image::RgbaImage::from_pixel(8, 6, image::Rgba([10, 20, 30, 128]))
            .save(&a)
            .unwrap();
        image::RgbImage::from_pixel(8, 6, image::Rgb([1, 2, 3]))
            .save(&b)
            .unwrap();
        let both = vec![a.clone(), b.clone()];

        let png = run(
            FileAction::Export {
                format: "png".into(),
                percent: 100,
            },
            &both,
        )
        .unwrap();
        assert_eq!(png.outputs.len(), 1, "a.png is already PNG");
        assert!(dir.join("b.png").exists());

        // Converting again never overwrites.
        run(
            FileAction::Export {
                format: "png".into(),
                percent: 100,
            },
            &[b.clone()],
        )
        .unwrap();
        assert!(dir.join("b (2).png").exists());

        let jpg = run(
            FileAction::Export {
                format: "jpg".into(),
                percent: 100,
            },
            &[a.clone()],
        )
        .unwrap();
        assert!(Path::new(&jpg.outputs[0]).ends_with("a.jpg"));

        let half = run(
            FileAction::Export {
                format: "original".into(),
                percent: 50,
            },
            &[b.clone()],
        )
        .unwrap();
        let img = image::open(&half.outputs[0]).unwrap();
        assert_eq!((img.width(), img.height()), (4, 3));

        let batch = export(&both, "webp", 75).unwrap();
        assert_eq!(batch.outputs.len(), 2);
        for file in batch.outputs {
            assert_eq!(image::image_dimensions(file).unwrap(), (6, 5));
        }
        let pdf = run(FileAction::ToPdf, &both).unwrap();
        assert!(pdf.outputs[0].ends_with("a (+1).pdf"));

        let z = run(FileAction::Zip, &both).unwrap();
        let reader = zip::ZipArchive::new(File::open(&z.outputs[0]).unwrap()).unwrap();
        assert_eq!(reader.len(), 2);

        assert!(run(
            FileAction::Export {
                format: "png".into(),
                percent: 100
            },
            &[dir.join("missing.png")]
        )
        .is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
