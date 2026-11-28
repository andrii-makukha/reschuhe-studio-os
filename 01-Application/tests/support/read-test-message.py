"""Decode the actual received MIME independently of the sending library."""
import hashlib
import json
from email import policy
from email.parser import BytesParser
from pathlib import Path
import sys

message = BytesParser(policy=policy.default).parsebytes(Path(sys.argv[1]).read_bytes())
result = {'subject': str(message['Subject']), 'from': message['From'].addresses[0].addr_spec,
          'to': [address.addr_spec for address in message['To'].addresses], 'id': str(message['Message-ID']),
          'text': message.get_body(preferencelist=('plain',)).get_content(),
          'html': message.get_body(preferencelist=('html',)).get_content(), 'attachments': []}
result['inline'] = [{'cid': str(part['Content-ID']), 'hash': hashlib.sha256(part.get_payload(decode=True)).hexdigest()}
                    for part in message.walk() if part.get_content_disposition() == 'inline']
for part in message.iter_attachments():
    payload = part.get_payload(decode=True)
    result['attachments'].append({'name': part.get_filename(), 'type': part.get_content_type(),
                                  'hash': hashlib.sha256(payload).hexdigest()})
print(json.dumps(result))
