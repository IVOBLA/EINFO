import test from "node:test";
import assert from "node:assert/strict";
import { configureRestoreLocation } from "../nginxRestoreConfig.mjs";

const domain = "einsatz.example.test";
const path = "/api/admin/backup/database/restore";
const root = `    location / {
        proxy_pass http://127.0.0.1:4040;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        auth_basic "Restricted {site}";
        proxy_read_timeout 86400;
    }`;
const site = `server {
    listen 80;
    server_name ${domain};
    return 301 https://$host$request_uri;
}
server {
    listen 443 ssl;
    server_name ${domain};
    include /etc/letsencrypt/options-ssl-nginx.conf;
    client_max_body_size 210m;
${root}
}
server {
    listen 443 ssl;
    server_name unrelated.example.test;
    client_max_body_size 5m;
    location / { proxy_pass http://127.0.0.1:1234; }
}
`;

test("add exact route using the actual upstream; keep the other vhosts and limit unchanged", () => {
  const result = configureRestoreLocation(site, domain);
  assert.ok(result.includes(root));
  assert.ok(result.includes("client_max_body_size 210m;"));
  assert.ok(result.endsWith(site.slice(site.indexOf("server {\n    listen 443 ssl;\n    server_name unrelated"))));
  const newBlock = result.slice(result.indexOf("location = " + path), result.indexOf("server {\n    listen 443 ssl;\n    server_name unrelated"));
  for (const directive of [
    "proxy_pass http://127.0.0.1:4040;", "client_max_body_size 20g;",
    "proxy_request_buffering off;", "client_body_timeout 300s;",
    "proxy_send_timeout 300s;", "proxy_read_timeout 14400s;",
    'auth_basic "Restricted {site}";', "proxy_set_header Host $host;",
  ]) assert.ok(newBlock.includes(directive), directive);
  assert.equal(configureRestoreLocation(result, domain), result, "repeat deployment must be idempotent");
});

test("existing exact location is updated instead of duplicated; custom bytes preserved", () => {
  const manual = site.replace(root, root + `\n    location = ${path} {\n        proxy_pass http://127.0.0.1:4040;\n        client_max_body_size 300m;\n        deny 192.0.2.1;\n    }`);
  const result = configureRestoreLocation(manual, domain, 500_000_000);
  assert.equal(result.split("location = " + path).length, 2);
  assert.ok(result.includes("client_max_body_size 500000000;"));
  assert.ok(result.includes("deny 192.0.2.1;"));
  assert.ok(result.includes(root));
  assert.equal(configureRestoreLocation(result, domain, 500_000_000), result);
});

test("comments and braces in quoted header values are not parsed as active directives", () => {
  const input = site.replace(root, root.replace("proxy_set_header Host $host;", '# location = '+path+' { }\n        proxy_set_header X-Test "abc;{}#";\n        proxy_set_header Host $host;'));
  const result = configureRestoreLocation(input, domain);
  assert.ok(result.includes('proxy_set_header X-Test "abc;{}#";'));
  assert.equal(configureRestoreLocation(result, domain), result);
});

test("reject ambiguous, more specific, or unsupported configurations instead of bypassing restrictions", () => {
  for (const input of [
    site.replace(root, root + "\n    location /api/ { deny all; }"),
    site.replace(root, root + "\n    location ~ /api { deny all; }"),
    site.replace(root, root + "\n    include /etc/nginx/custom.conf;"),
    site.replace(root, root.replace("http://127.0.0.1:4040", "http://anotherhost:4040")),
    site.replace(root, root.replace("proxy_set_header Host $host;", "include /etc/nginx/security.conf;")),
    site.replace(root, root + `\n    location = ${path} { proxy_pass http://127.0.0.1:9999; }`),
  ]) assert.throws(() => configureRestoreLocation(input, domain));
  assert.throws(() => configureRestoreLocation(site, "unknown.example.test"));
  assert.throws(() => configureRestoreLocation(site, domain, 0));
});

test("automatic discovery matches arbitrary domain by actual EINFO port, not a hardcoded name",()=>{
  const result=configureRestoreLocation(site,"",undefined,{port:"4040",technicalLog:true});
  assert.ok(result.includes("client_max_body_size 20g;"));
  assert.equal(result.match(/access_log \/var\/log\/einfo-nginx\/restore.log einfo_technical;/g)?.length,1);
  assert.equal(configureRestoreLocation(result,"",undefined,{port:"4040",technicalLog:true}),result);
  assert.throws(()=>configureRestoreLocation(site,"",undefined,{port:"4000"}));
  assert.throws(()=>configureRestoreLocation(site.replace("127.0.0.1:1234","127.0.0.1:4040"),"",undefined,{port:"4040"}));
});
test("explicit domain must also match requested port when provided",()=>{
  assert.throws(()=>configureRestoreLocation(site,domain,undefined,{port:"1234"}));
});
test("technical logs preserve existing location access log and reject explicit off",()=>{
  const custom=site.replace(root,root.replace("proxy_http_version 1.1;","access_log /var/log/nginx/custom.log combined;\n        proxy_http_version 1.1;"));
  const result=configureRestoreLocation(custom,domain,undefined,{technicalLog:true});
  assert.ok(result.includes("access_log /var/log/nginx/custom.log combined;"));
  assert.throws(()=>configureRestoreLocation(custom.replace("access_log /var/log/nginx/custom.log combined;","access_log off;"),domain,undefined,{technicalLog:true}));
});
test("general audio limit changes only the selected server and not the unrelated host",()=>{
  const input=site.replace("client_max_body_size 210m;","client_max_body_size 5m;");
  const result=configureRestoreLocation(input,"",undefined,{port:"4040",technicalLog:true,audioMB:210});
  assert.ok(result.includes("client_max_body_size 210m;"));
  assert.ok(result.endsWith(site.slice(site.indexOf("server {\n    listen 443 ssl;\n    server_name unrelated"))));
  assert.equal(configureRestoreLocation(result,"",undefined,{port:"4040",technicalLog:true,audioMB:210}),result);
});
