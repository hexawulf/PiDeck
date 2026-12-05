# PiDeck NGINX Configuration

This directory contains an example NGINX site configuration for `pideck.example.com`.

## Enable the Site

Copy the file to `/etc/nginx/sites-available/` and create a symlink in `sites-enabled`:

```bash
sudo cp docs/nginx/pideck.example.conf /etc/nginx/sites-available/pideck.example.com
sudo ln -s /etc/nginx/sites-available/pideck.example.com /etc/nginx/sites-enabled/
```

## Test and Reload NGINX

Always verify the configuration before reloading NGINX:

```bash
sudo nginx -t
sudo systemctl reload nginx
```
