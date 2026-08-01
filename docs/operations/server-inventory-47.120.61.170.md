# Server Inventory: 47.120.61.170

Captured: 2026-08-01 CST

## Retained Platform

- Alibaba Cloud ECS `i-f8z1wmtud9gqop7q7cpf`, region `cn-heyuan`.
- Ubuntu 22.04.5 LTS, Linux 5.15, x86_64.
- 1.6 GiB RAM, 2 GiB Swap, 40 GiB system disk with about 32 GiB free.
- OpenSSH on public port 22.
- Nginx 1.18 on public port 80; port 443 allowed but not yet configured.
- UFW active: deny incoming by default; only 22, 80 and 443 allowed.
- OpenJDK 21 retained for possible tooling compatibility.
- Alibaba Cloud agent, security, backup and OS services retained.

## Old Application

- systemd unit: `jianyi.service` at `/etc/systemd/system/jianyi.service`.
- process user/group: `jianyi:jianyi`.
- executable: `/opt/jianyi/app/jianyi.jar`.
- configuration: `/etc/jianyi/jianyi.env`.
- working data and H2 database: `/var/lib/jianyi`.
- Nginx site: `/etc/nginx/sites-available/jianyi` and enabled symlink.
- Java process bound only to `127.0.0.1:8080`.
- No PostgreSQL, Docker, Node.js, pnpm or old business cron jobs were present.

No secret values from `/etc/jianyi/jianyi.env` were read or recorded.
