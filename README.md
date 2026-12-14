# Mouse Vision Lab

A browser-only visual neuroscience demo that approximates a mouse-eye view, a simple oriented V1 receptive-field response, and an overhead looming cue. It is an educational visualization, not a validated model of mouse perception or behavior.

## Run locally

Open `index.html` in a modern browser for image simulation. Webcam access requires a secure context: use `https://` (such as GitHub Pages) or `http://localhost`. No server, package installation, or API key is required.

You can also serve the repository locally with any static HTTP server. For example, with Python installed:

```sh
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Use

1. Select an image/video or grant camera access with **Use webcam**.
2. Tune acuity, UV-channel emphasis, and the Gabor filter orientation.
3. Use a video or webcam to see the looming heuristic update; still images cannot provide motion cues.
4. Stop the webcam when finished. Local media is processed in the browser and is not uploaded.

## What is being approximated

- **Acuity / spatial detail:** mouse visual acuity varies across studies and retinal regions. The slider controls the strength of a low-resolution spatial filter; it is not a calibrated cycles-per-degree optical model. The shown 0.5 cycles/degree is a commonly cited approximate value.
- **UV and green channels:** mice have short-wavelength-sensitive (UV-sensitive) and middle-wavelength-sensitive (green-sensitive) cone opsins, with regional variation. This demo estimates an “UV” channel from visible blue values and enriches it toward the top of the frame. Standard RGB cameras do not capture ultraviolet, and this false color is not a spectral measurement.
- **Field of view:** eyes positioned laterally provide a broad field with a smaller binocular overlap (often described around 40 degrees). The overlay and diagram are guides only. A single input image cannot reveal unseen parts of a 360-degree scene.
- **V1 response:** the response pane convolves image luminance with one small, oriented Gabor kernel and displays absolute filter energy. It illustrates oriented receptive fields; it is not a trained neural model and predicts no measured neuron’s activity.
- **Looming cue:** a simple frame-to-frame increase in dark pixels in the upper portion of the image raises the meter. It is a visual heuristic, not a reproduction of escape circuitry or a behavioral classifier.

## GitHub Pages deployment

This repository includes a GitHub Actions workflow at `.github/workflows/pages.yml`. Push to `main` (or run the workflow manually), then in the repository settings choose **Pages → Build and deployment → GitHub Actions**. The workflow publishes this static site; there is no backend to configure.

For webcam access, use the HTTPS GitHub Pages URL. The workflow only publishes static app files and does not upload user-selected media.

## References

- Umino, Y. et al. (2008). *Visual acuity and contrast sensitivity in the mouse*. Vision Research. [PubMed](https://pubmed.ncbi.nlm.nih.gov/18394690/)
- Szél, A. et al. (1992). *A large population of blue- and green-sensitive cones in the mouse retina*. Neuroscience Letters. [DOI](https://doi.org/10.1016/0304-3940(92)90372-9)
- Hughes, A. (1977). *The topography of vision in mammals of contrasting life style: comparative optics and retinal organisation*. In The Visual System in Vertebrates. [DOI](https://doi.org/10.1007/978-3-642-66468-3_8)
- Niell, C. M. & Stryker, M. P. (2008). *Highly selective receptive fields in mouse visual cortex*. Journal of Neuroscience. [DOI](https://doi.org/10.1523/JNEUROSCI.0623-08.2008)
- Lee, D. et al. (2020). *A mouse model of visual looming*. [PubMed search](https://pubmed.ncbi.nlm.nih.gov/?term=mouse+visual+looming+escape+circuit)

The numeric values and visual transformations in this demo are intentionally illustrative. See the cited studies for experimental methods, species differences, and measurement-specific estimates.

## Dummy mouse arena (Layer 3)

`arena.js` renders a first-person, wide-angle view from a virtual mouse's head and feeds it into the same mouse-eye filter and V1 Gabor panel as any video.
The mouse reads its own rendered upper visual field: a dark region that grows quickly triggers freeze, then flight to the burrow. It seeks cheese it can see and will not step off the visual cliff.
Controls: click the map to send the mouse, drag objects (including the hawk), double-click to dive the hawk at a spot, Space to dive at the mouse, WASD or arrows to drive, drag the mouse-eye view to turn its head.
A hawk approaching from the roughly 80° blind spot behind the head can catch the mouse because it is never seen.

## Layer 2: V1 population model

`v1.js` runs entirely in the browser (so it deploys on GitHub Pages). The mouse-eye image is passed through 8 orientations x 3 spatial frequencies of quadrature Gabor pairs tiled across the field, then complex-cell energy, then divisive normalisation. You can click the orientation map to pick a neuron, then see its receptive field, its orientation tuning (measured in silico with gratings through the same model), and its live firing rate with Poisson spikes. The population histogram shows which orientations dominate the scene.

Model units: the grid is assumed to span 100 deg, spatial frequencies are 0.067 / 0.133 / 0.2 cycles/deg. It is a teaching model and is **not** fitted to data.

`models/gabor_v1.py` is a NumPy twin of the same model. `data/allen_loader.py` loads Allen Brain Observatory static-grating tuning through the AllenSDK so the toy tuning can be compared with real neurons (use `notebooks/`). A CNN trained on Allen/Sensorium data needs a GPU and large downloads, so it would run as a separate Streamlit/Gradio app (Hugging Face Spaces) and is not part of the Pages build.

## Deploy

Push to `main`. `.github/workflows/pages.yml` publishes the repository root to GitHub Pages (enable Settings > Pages > Source: GitHub Actions).
