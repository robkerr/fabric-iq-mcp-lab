FROM docker.io/library/python:3.13-slim AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONNOUSERSITE=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
USER nobody
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM runtime AS azure-cli
USER root
RUN python -m venv /opt/azure-cli \
    && /opt/azure-cli/bin/pip install --no-cache-dir azure-cli==2.94.0 \
    && ln -s /opt/azure-cli/bin/az /usr/local/bin/az \
    && mkdir -p /home/nobody/.azure \
    && chown nobody:nogroup /home/nobody/.azure
ENV AZURE_CONFIG_DIR=/home/nobody/.azure
USER nobody

FROM runtime AS production
