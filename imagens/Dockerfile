# O mesmo programa em um computador da nuvem com placa NVIDIA (RunPod, Vast.ai, Google Cloud…). Monte o config.json em /dados.
FROM ubuntu:24.04
ARG BLENDER=5.2.0
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libice6 libgl1 libegl1 libgomp1 && rm -rf /var/lib/apt/lists/* \
 && mkdir /blender && curl -fsSL "https://download.blender.org/release/Blender${BLENDER%.*}/blender-${BLENDER}-linux-x64.tar.xz" | tar -xJ -C /blender --strip-components=1
COPY trabalhador.py render.py montar.py /programa/
ENV NVIDIA_DRIVER_CAPABILITIES=all
CMD ["/blender/blender", "--background", "--factory-startup", "--python", "/programa/trabalhador.py", "--", "/dados/config.json"]
