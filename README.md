# Pointastic Viewer

Simple and modern web-based pointcloud viewer

A browser-based alternative to CloudCompare. Simply drag-and-drop your LAS/LAZ/COPC/PLY files or load them from a server for quick inspection. Everything runs client-side in your browser — simple to use, and privacy-friendly since your files never leave your machine.

## Try it online

[thomasschnapka.github.io/pointastic](https://thomasschnapka.github.io/pointastic/)

## Running locally

```sh
git clone <this-repo-url>
cd pointastic
docker compose up
```

Open [localhost:5173](http://localhost:5173/).

## Acknowledgements

- [Potree](https://www.cg.tuwien.ac.at/research/publications/2016/SCHUETZ-2016-POT/SCHUETZ-2016-POT-thesis.pdf) for the octree loading approach
- [copc.js](https://github.com/connormanning/copc.js) for COPC/LAZ parsing
- [Three.js](https://threejs.org/) for rendering
