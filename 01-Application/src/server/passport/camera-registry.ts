import 'server-only';
import { X509Certificate } from 'node:crypto';
import { AccessError } from '../staff-access/access-error';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import type { CameraDevice } from '@/staff-access/access-contract';

const clientAuth = '1.3.6.1.5.5.7.3.2';
const operatorScope = "NOT EXISTS (SELECT 1 FROM employee_roles r WHERE r.employee_id=e.id AND r.role NOT IN ('Reception','ProcessingEmployee'))";
const cameraRole = "EXISTS (SELECT 1 FROM employee_roles r WHERE r.employee_id=e.id AND r.role IN ('Reception','ProcessingEmployee','Management'))";

export function listCameras(db:Sqlite, full:boolean) {
  return many<CameraDevice>(db,`SELECT d.fingerprint,d.label,d.employee_id employeeId,d.revoked_at revokedAt,d.expires_at expiresAt
    FROM camera_devices d JOIN employee_accounts e ON e.id=d.employee_id
    WHERE ${full?'1':operatorScope} ORDER BY d.created_at DESC,d.fingerprint`);
}

export function bindCamera(db:Sqlite,full:boolean,actor:string,now:number,employee:string,label:string,pem:string) {
  if(!label.trim() || label.length>60 || /[\p{Cc}\p{Cf}]/u.test(label) || pem.length>12000 ||
    !/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$/.test(pem.trim()))throw new AccessError('INVALID_INPUT');
  if(!one(db,`SELECT 1 FROM employee_accounts e WHERE e.id=? AND e.active=1 AND ${cameraRole} AND ${full?'1':operatorScope}`,employee))throw new AccessError('FORBIDDEN');
  let cert:X509Certificate;
  try {cert=new X509Certificate(pem);} catch {throw new AccessError('INVALID_INPUT');}
  const expires=cert.validToDate.getTime();
  if(cert.ca || !cert.keyUsage?.includes(clientAuth) || cert.validFromDate.getTime()>now || expires<=now)throw new AccessError('INVALID_INPUT');
  const fingerprint=cert.fingerprint256;
  const prior=one<Pick<CameraDevice,'employeeId'|'label'|'revokedAt'>>(db,'SELECT employee_id employeeId,label,revoked_at revokedAt FROM camera_devices WHERE fingerprint=?',fingerprint);
  if(prior) {
    if(prior.employeeId!==employee || prior.label!==label.trim() || prior.revokedAt!==null)throw new AccessError('CONFLICT');
    return;
  }
  run(db,'INSERT INTO camera_devices(fingerprint,employee_id,label,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?)',
    fingerprint,employee,label.trim(),actor,now,expires);
}

export function revokeCamera(db:Sqlite,full:boolean,actor:string,now:number,fingerprint:string) {
  const device=one<{revokedAt:number|null}>(db,`SELECT d.revoked_at revokedAt FROM camera_devices d
    JOIN employee_accounts e ON e.id=d.employee_id WHERE d.fingerprint=? AND ${full?'1':operatorScope}`,fingerprint);
  if(!device)throw new AccessError('FORBIDDEN');
  if(device.revokedAt===null)run(db,'UPDATE camera_devices SET revoked_by=?,revoked_at=? WHERE fingerprint=?',actor,now,fingerprint);
}

// The gateway must pass the certificate verified by the TLS socket on this request.
export function cameraEmployee(db:Sqlite,peer:X509Certificate,now:number) {
  return one<{id:string}>(db,`SELECT e.id FROM camera_devices d JOIN employee_accounts e ON e.id=d.employee_id
    JOIN password_credentials p ON p.employee_id=e.id WHERE d.fingerprint=? AND d.revoked_at IS NULL AND d.expires_at>?
    AND e.active=1 AND p.must_change=0 AND ${cameraRole}`,peer.fingerprint256,now)?.id;
}
