# azryann.github.io

A drawing of a brain in which every paper, idea and subject of mine is a neuron. Live at https://azryann.github.io

## Changing what it shows

Everything is in `content.js`. Add one entry, say which neurons it sends its signal `to`, and commit. The drawing wires it in and arranges itself again.

## How the neurons work

`neurons.js` solves the Hodgkin-Huxley equations for every neuron, 40 times slower than life. Each one has sodium, potassium and leak currents. A spike travels down the axon, arrives after a delay and opens synapses on the next neuron. One idea alone is too weak to make a paper fire; about half of them must arrive together. Spikes start from small random pulses, or when you press Fire. The wiring is the map of my work, not real anatomy.

## Running it on your own computer

Run `python -m http.server` in this folder and open http://localhost:8000. Opening `index.html` directly does not work, because browsers block module scripts from local files.

## Credits

- Cortical surface: fsaverage5 from FreeSurfer (Fischl et al., 1999). It is an average adult brain.
- Regions: Desikan-Killiany atlas (Desikan et al., 2006), on the fsaverage5 surface distributed with abagen.
- The cerebellum, brain stem and neuron shapes are modelled, not scans.
- Neuron model: Hodgkin and Huxley, Journal of Physiology, 1952.
- 3D drawing: three.js (MIT licence).
- Typefaces: Alegreya and Alegreya Sans by Juan Pablo del Peral (SIL Open Font License).
