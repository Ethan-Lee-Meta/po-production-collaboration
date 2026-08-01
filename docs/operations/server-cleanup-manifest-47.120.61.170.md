# Server Cleanup Manifest: 47.120.61.170

## Temporary Rollback Backup

Before cleanup, archive these exact resources to a root-only timestamped archive:

- `/etc/systemd/system/jianyi.service`
- `/etc/nginx/sites-available/jianyi`
- `/etc/jianyi`

The temporary archive is removed after the new deployment and restart checks pass. Old H2 business data is not migrated into the new platform.

## Stop And Remove

1. Stop and disable `jianyi.service`.
2. Remove `/etc/nginx/sites-enabled/jianyi`.
3. Remove `/etc/nginx/sites-available/jianyi`.
4. Remove `/etc/systemd/system/jianyi.service`.
5. Remove `/opt/jianyi`.
6. Remove `/var/lib/jianyi`.
7. Remove `/etc/jianyi`.
8. Remove the `jianyi` system user and group after its files are removed.
9. Reload systemd and validate Nginx before reloading it.

No wildcard deletion is permitted. Ubuntu, SSH, Nginx, Java, Swap, UFW, system users, Alibaba Cloud agents and `/var/www/html` are retained.
