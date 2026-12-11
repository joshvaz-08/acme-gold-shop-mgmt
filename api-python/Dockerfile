FROM python:3.12-slim
WORKDIR /app
COPY api-python/requirements.txt .
COPY api-python/wheels/ /wheels/
# Install from the bundled wheels first (no network). Fall back to PyPI with long timeouts and retries,
# then to a source build with libpq headers.
RUN pip install --no-cache-dir --no-index --find-links=/wheels -r requirements.txt \
 || pip install --no-cache-dir --prefer-binary --default-timeout=120 --retries 8 -r requirements.txt \
 || (apt-get update && apt-get install -y --no-install-recommends gcc libpq-dev \
     && pip install --no-cache-dir --default-timeout=120 --retries 8 "psycopg2>=2.9.10,<2.10" \
     && apt-get purge -y gcc libpq-dev && apt-get install -y --no-install-recommends libpq5 \
     && rm -rf /var/lib/apt/lists/*)
# Fail the image build, not the first request, if the database driver is missing.
RUN python -c "import psycopg2, psycopg2.extras, psycopg2.pool; print('psycopg2', psycopg2.__version__)"
COPY api-python/ .
USER nobody
CMD ["python","-u","server.py"]
