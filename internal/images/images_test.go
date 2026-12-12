package images_test

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/images"
)

var (
	pngBytes  = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 8)...)
	jpegBytes = append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, make([]byte, 12)...)
	gifBytes  = append([]byte("GIF89a"), make([]byte, 8)...)
	webpBytes = append([]byte("RIFF\x00\x00\x00\x00WEBP"), make([]byte, 4)...)
)

func TestSniff(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		data []byte
		want string
		err  error
	}{
		{"png", pngBytes, images.PNG, nil},
		{"jpeg", jpegBytes, images.JPEG, nil},
		{"gif87a", append([]byte("GIF87a"), 0, 0), images.GIF, nil},
		{"gif89a", gifBytes, images.GIF, nil},
		{"webp", webpBytes, images.WebP, nil},
		{"bmp", append([]byte("BM"), make([]byte, 20)...), "", images.ErrFormat},
		{"pdf", []byte("%PDF-1.7\n%abcdef"), "", images.ErrFormat},
		{"riff but not webp", append([]byte("RIFF\x00\x00\x00\x00WAVE"), 0, 0), "", images.ErrFormat},
		{"too few bytes", []byte{0x89}, "", images.ErrFormat},
		{"empty", nil, "", images.ErrFormat},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got, err := images.Sniff(tt.data)
			if got != tt.want || !errors.Is(err, tt.err) {
				t.Errorf("Sniff() = %q, %v, want %q, %v", got, err, tt.want, tt.err)
			}
		})
	}
}

func TestCheck(t *testing.T) {
	t.Parallel()

	pad := func(head []byte, n int) []byte { return append(bytes.Clone(head), make([]byte, n-len(head))...) }

	if got, err := images.Check(pad(pngBytes, images.MaxSize)); got != images.PNG || err != nil {
		t.Errorf("Check(20 MB) = %q, %v, want PNG, nil", got, err)
	}
	if _, err := images.Check(pad(pngBytes, images.MaxSize+1)); !errors.Is(err, images.ErrTooLarge) {
		t.Errorf("Check(20 MB + 1) = %v, want ErrTooLarge", err)
	}
	if _, err := images.Check(make([]byte, images.MaxSize+1)); !errors.Is(err, images.ErrTooLarge) {
		t.Errorf("Check(20 MB + 1 of no format) = %v, want ErrTooLarge: the size comes before the format", err)
	}
}

func TestExt(t *testing.T) {
	t.Parallel()

	for mediaType, want := range map[string]string{images.PNG: ".png", images.JPEG: ".jpg", images.GIF: ".gif", images.WebP: ".webp"} {
		if got := images.Ext(mediaType); got != want {
			t.Errorf("Ext(%q) = %q, want %q", mediaType, got, want)
		}
	}
}

func TestSave(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved, err := images.Save(dir, []images.Upload{
		{Image: images.Image{Origin: images.OriginUser}, Data: pngBytes},
		{Image: images.Image{Origin: images.OriginCard, Issue: "o/n#1", Alt: "logo", Position: 1, Count: 2}, Data: jpegBytes},
	})
	if err != nil {
		t.Fatalf("Save() = %v, want nil", err)
	}
	if len(saved) != 2 {
		t.Fatalf("Save() = %d images, want 2", len(saved))
	}
	if saved[0].ID == "" || saved[0].ID == saved[1].ID {
		t.Errorf("ids = %q, %q, want two different ones", saved[0].ID, saved[1].ID)
	}
	want := images.Image{ID: saved[1].ID, MediaType: images.JPEG, Origin: images.OriginCard, Issue: "o/n#1", Alt: "logo", Position: 1, Count: 2}
	if diff := cmp.Diff(want, saved[1]); diff != "" {
		t.Errorf("saved[1] mismatch (-want +got):\n%s", diff)
	}
	if saved[0].MediaType != images.PNG {
		t.Errorf("saved[0].MediaType = %q, want PNG", saved[0].MediaType)
	}

	for i, content := range [][]byte{pngBytes, jpegBytes} {
		path := images.Path(dir, saved[i])
		if want := filepath.Join(dir, "images", saved[i].ID+images.Ext(saved[i].MediaType)); path != want {
			t.Errorf("Path() = %q, want %q", path, want)
		}
		got, readErr := images.Read(dir, saved[i])
		if readErr != nil || !bytes.Equal(got, content) {
			t.Errorf("Read(%d) = %v, %v, want the saved bytes", i, got, readErr)
		}
		info, statErr := os.Stat(path)
		if statErr != nil {
			t.Fatalf("Stat() = %v", statErr)
		}
		if info.Mode().Perm() != 0o600 {
			t.Errorf("file mode = %v, want 0600", info.Mode().Perm())
		}
	}
	info, err := os.Stat(filepath.Join(dir, "images"))
	if err != nil {
		t.Fatalf("Stat(images) = %v", err)
	}
	if info.Mode().Perm() != 0o700 {
		t.Errorf("folder mode = %v, want 0700", info.Mode().Perm())
	}
}

func TestSaveKeepsTheIDItComesWith(t *testing.T) {
	t.Parallel()

	const id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
	dir := t.TempDir()
	saved, err := images.Save(dir, []images.Upload{{Image: images.Image{ID: id, Origin: images.OriginCard}, Data: pngBytes}})
	if err != nil {
		t.Fatalf("Save() = %v, want nil", err)
	}
	if len(saved) != 1 || saved[0].ID != id {
		t.Fatalf("Save() = %v, want one image with the id %s", saved, id)
	}
	if _, err := os.Stat(filepath.Join(dir, "images", id+".png")); err != nil {
		t.Errorf("Stat(images/%s.png) = %v, want the file", id, err)
	}
}

func TestSaveRemovesWhatItWroteWhenOneFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved, err := images.Save(dir, []images.Upload{{Data: pngBytes}, {Data: []byte("not an image at all")}})
	if saved != nil || !errors.Is(err, images.ErrFormat) {
		t.Fatalf("Save() = %v, %v, want nil, ErrFormat", saved, err)
	}
	if !strings.Contains(err.Error(), "image 2") {
		t.Errorf("error = %q, want the index of the image", err)
	}
	entries, readErr := os.ReadDir(filepath.Join(dir, "images"))
	if readErr != nil || len(entries) != 0 {
		t.Errorf("images/ = %v, %v, want an empty folder", entries, readErr)
	}
}

func TestSaveRefusesALargeImage(t *testing.T) {
	t.Parallel()

	_, err := images.Save(t.TempDir(), []images.Upload{{Data: make([]byte, images.MaxSize+1)}})
	if !errors.Is(err, images.ErrTooLarge) {
		t.Errorf("Save() = %v, want ErrTooLarge", err)
	}
}

func TestSaveWithoutUploadsCreatesNothing(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	if saved, err := images.Save(dir, nil); saved != nil || err != nil {
		t.Errorf("Save(nil) = %v, %v, want nil, nil", saved, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "images")); !os.IsNotExist(err) {
		t.Errorf("Stat(images) = %v, want not exist", err)
	}
}

func TestRemoveIgnoresAFileThatIsGone(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	saved, err := images.Save(dir, []images.Upload{{Data: pngBytes}, {Data: gifBytes}})
	if err != nil {
		t.Fatalf("Save() = %v", err)
	}
	if err := os.Remove(images.Path(dir, saved[0])); err != nil {
		t.Fatalf("Remove() = %v", err)
	}

	images.Remove(dir, saved)

	for _, img := range saved {
		if _, err := os.Stat(images.Path(dir, img)); !os.IsNotExist(err) {
			t.Errorf("Stat(%s) = %v, want not exist", img.ID, err)
		}
	}
}

func TestLabel(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		n    int
		img  images.Image
		want string
	}{
		{"user", 3, images.Image{Origin: images.OriginUser}, "Image 3: attached by the user."},
		{"card", 1, images.Image{Origin: images.OriginCard, Issue: "owner/name#474", Position: 1, Count: 2}, "Image 1: image 1 of 2 in the body of the card owner/name#474."},
		{"epic", 2, images.Image{Origin: images.OriginEpic, Issue: "owner/name#470", Position: 1, Count: 1}, "Image 2: image 1 of 1 in the body of the epic owner/name#470."},
		{"card with alt", 1, images.Image{Origin: images.OriginCard, Issue: "owner/name#474", Position: 1, Count: 2, Alt: "Logo do MySpec"}, `Image 1: image 1 of 2 in the body of the card owner/name#474 (alt text: "Logo do MySpec").`},
		{"draft", 2, images.Image{Origin: images.OriginDraft, Draft: "d-1"}, "Image 2: put by the user in the body of the draft d-1 while editing it."},
		{"draft with alt", 1, images.Image{Origin: images.OriginDraft, Draft: "d-1", Alt: "x"}, `Image 1: put by the user in the body of the draft d-1 while editing it (alt text: "x").`},
		{"user with alt", 1, images.Image{Origin: images.OriginUser, Alt: "x"}, `Image 1: attached by the user (alt text: "x").`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			if got := images.Label(tt.n, tt.img); got != tt.want {
				t.Errorf("Label() = %q, want %q", got, tt.want)
			}
		})
	}
}

const refID = "0b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b"

func TestRef(t *testing.T) {
	t.Parallel()

	got := images.Ref(images.Image{ID: refID, MediaType: images.JPEG})
	if want := "images/" + refID + ".jpg"; got != want {
		t.Errorf("Ref() = %q, want %q", got, want)
	}
}

func TestParseRef(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		dest string
		want images.Image
		ok   bool
	}{
		{"relative", "images/" + refID + ".png", images.Image{ID: refID, MediaType: images.PNG}, true},
		{"dot slash", "./images/" + refID + ".webp", images.Image{ID: refID, MediaType: images.WebP}, true},
		{"jpg", "images/" + refID + ".jpg", images.Image{ID: refID, MediaType: images.JPEG}, true},
		{"gif", "images/" + refID + ".gif", images.Image{ID: refID, MediaType: images.GIF}, true},
		{"upper case id", "images/" + strings.ToUpper(refID) + ".png", images.Image{}, false},
		{"unknown extension", "images/" + refID + ".bmp", images.Image{}, false},
		{"parent folder", "../images/" + refID + ".png", images.Image{}, false},
		{"not an id", "images/x.png", images.Image{}, false},
		{"remote", "https://example.com/images/" + refID + ".png", images.Image{}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got, ok := images.ParseRef(tt.dest)
			if ok != tt.ok || got != tt.want {
				t.Errorf("ParseRef(%q) = %+v, %v, want %+v, %v", tt.dest, got, ok, tt.want, tt.ok)
			}
		})
	}
}

func TestReferenceLabel(t *testing.T) {
	t.Parallel()

	img := images.Image{ID: refID, MediaType: images.PNG, Origin: images.OriginUser}
	want := "Image 1: attached by the user. In a draft it is images/" + refID + ".png."
	if got := images.ReferenceLabel(1, img); got != want {
		t.Errorf("ReferenceLabel() = %q, want %q", got, want)
	}
}
