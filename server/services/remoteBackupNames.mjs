export const REMOTE_BACKUP_NAME=/^einfo-(manual|scheduled-external)-[a-z][a-z0-9-]*-[a-f0-9-]{36}(\.dump(?:\.gpg)?|\.tar(?:\.gz)?(?:\.gpg)?|\.journals\.tar(?:\.gpg)?|(?:\.plain)?\.json)$/;

export function remoteBackupSuffixes(target,encrypted) {
  const format=target.startsWith("package-")?".tar":target==="files"?".tar.gz":".dump";
  return encrypted
    ? {artifact:format+".gpg",journals:".journals.tar.gpg",manifest:".json"}
    : {artifact:format,journals:".journals.tar",manifest:".plain.json"};
}
