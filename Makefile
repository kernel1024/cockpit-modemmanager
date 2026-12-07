PREFIX ?= /usr/local
DESTDIR ?=
PACKAGE_DIR = $(DESTDIR)$(PREFIX)/share/cockpit/modemmanager
UI = manifest.json index.html style.css modem.js app.js
.PHONY: all install uninstall test
all:
	@echo "No build step required. Run make install."
install:
	install -d -m 0755 "$(PACKAGE_DIR)"
	install -m 0644 $(addprefix ui/,$(UI)) "$(PACKAGE_DIR)/"
uninstall:
	@set -e; dir="$(PACKAGE_DIR)"; if [ -d "$$dir" ]; then \
		for f in $(UI); do rm -f "$$dir/$$f"; done; \
		rmdir --ignore-fail-on-non-empty "$$dir"; \
	fi
test:
	node --check ui/modem.js
	node --check ui/app.js
	node --test tests/test_modem.js
