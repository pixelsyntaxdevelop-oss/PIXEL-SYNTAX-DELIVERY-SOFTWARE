"""Generate visibly synthetic document fixtures in a directory supplied by the reviewer."""
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont

output = Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)


def scan(title, lines):
    image = Image.new("RGB", (1080, 700), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((22, 22, 1058, 678), outline="#25354a", width=4)
    draw.text((65, 70), "SYNTHETIC TEST FIXTURE — NOT VALID", fill="#8b1a1a",
              font=ImageFont.truetype("DejaVuSans.ttf", 34))
    draw.text((65, 145), title, fill="#25354a", font=ImageFont.truetype("DejaVuSans.ttf", 42))
    for index, line in enumerate(lines):
        draw.text((65, 235 + index * 65), line, fill="black",
                  font=ImageFont.truetype("DejaVuSans.ttf", 32))
    return image


front = scan("Emirates ID (front)", [
    "Full Name: Synthetic Alice Example", "ID Number: 784-1990-0000000-1",
    "Date of Birth: 1990-01-01", "Nationality: United Arab Emirates",
])
back = scan("Emirates ID (back)", [
    "ID Number: 784-1990-0000000-1", "Issue Date: 2025-01-01", "Expiry Date: 2030-01-01",
])
front.save(output / "emirates-id.png")
front.save(output / "scanned-multipage.pdf", save_all=True, append_images=[back])
scan("Passport", [
    "Full Name: Synthetic Alice Example", "Passport Number: ZX0000000",
    "Date of Birth: 1990-01-01", "Issue Date: 2025-01-01", "Expiry Date: 2030-01-01",
]).save(output / "passport.png")
scan("Passport", [
    "Full Name: Synthetic Different Person", "Passport Number: ZX0000009",
    "Date of Birth: 1991-01-01",
]).save(output / "conflict-passport.png")
Image.new("RGB", (250, 250), "white").save(output / "unreadable.png")
