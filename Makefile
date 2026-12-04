.PHONY: install dev dev-local dev-national dev-estadual build preview lint test test-client clean help

install:
	npm ci

dev:
	npm run dev

dev-local:
	npm run dev -- --host 127.0.0.1 --port 5173

dev-estadual dev-national:
	npm run dev -- --mode national-local --host 127.0.0.1 --port 5173

build:
	npm run build

preview:
	npm run preview

lint:
	npm run lint

test:
	npm test

test-client:
	npm run test:client

clean:
	rm -rf dist

help:
	@grep -E '^[a-zA-Z_-]+:.*?$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?$$"}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'

