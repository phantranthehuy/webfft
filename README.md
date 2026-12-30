# WebFFT

Browser-based lab for the discrete Fourier transform (DFT), fast Fourier transform (FFT), and real-time audio signal processing. Microphone audio is processed locally.

| Module | Capabilities |
| --- | --- |
| Simulator | Step through the DFT with real or complex inputs and inspect the FFT butterfly diagram. |
| Analyzer | View the microphone spectrum and spectrogram. Compare Hann, Hamming, and Blackman windows. |
| DTMF decoder | Generate and identify telephone keypad tones. |
| Noise reduction | Explore spectral subtraction using an AudioWorklet. |
| Instrument tuner | Estimate pitch with YIN and display tuning error in cents. |

## Run locally

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [localhost:8080](http://localhost:8080). Microphone access requires localhost or HTTPS and browser permission.

## Development

- [src/dsp](src/dsp) contains the signal-processing algorithms.
- [src/ui](src/ui) contains the interactive views.
- [src/audioWorklet](src/audioWorklet) contains the audio processing worklets.
- [tests](tests) contains the Node.js test suite.

Run `npm test` from the repository root. Deploy the root directory to any static HTTPS host. The web app manifest and service worker provide PWA support.

[Original Vietnamese documentation](docs/vi/README.md)
