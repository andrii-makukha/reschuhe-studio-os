'use client';
import {useCallback} from 'react';
import {Button} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import type {useDocumentRequest} from '@/reception-documents/use-documents';
import {LocalPdfViewer} from '@/reception-documents/pdf-viewer';
import type {InvoicePdfRef} from './contract';
import {archiveText} from './text';

export function InvoicePdfViewer({file,onOriginal,onClose}:{file:InvoicePdfRef;onOriginal:()=>void;onClose:()=>void}){
  const {locale}=useLocalization(),m=archiveText[locale];
  const {orderId,invoiceId,correctionId}=file;
  const read=useCallback((request:ReturnType<typeof useDocumentRequest>)=>request({orderId,invoiceId,correctionId},true),[orderId,invoiceId,correctionId]);
  return <LocalPdfViewer key={file.number} title={(correctionId?m.correction:m.original)+' · '+file.number} number={file.number}
    read={read} endpoint="invoice-archive" onClose={onClose} testId="invoice-preview" actions={correctionId&&<Button variant="secondary" onClick={onOriginal}>{m.sourcePdf}</Button>}/>;
}
