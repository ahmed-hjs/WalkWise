# Image de développement WalkWise : Node + Ionic CLI + Angular CLI + Firebase CLI
# Java est requis par l'émulateur Firestore.
FROM node:22-trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-21-jre-headless procps procps git bash curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g @ionic/cli @angular/cli firebase-tools

WORKDIR /workspace
