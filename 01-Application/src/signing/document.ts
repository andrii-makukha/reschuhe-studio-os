export const draftVersion='S03-2026-11-23.1';
export const signingText={
 de:{
  title:'Aufnahmebedingungen · Übungsfassung',terms:'Bedingungen der Aufnahme',
  termsBody:'Die Studioleitung stimmt Leistungen, Preis und Änderungen gesondert mit Ihnen ab. Diese Übungsfassung dient der Erprobung der digitalen Aufnahme. Sie löst weder einen Auftrag noch eine Zahlung aus.',
  privacy:'Hinweis zur Datenverarbeitung',privacyBody:'Im Test speichert ReSchuhe dieses Dokument mit Kundennummer, Textfassung, Ihren Entscheidungen und Ihrer Unterschrift. Für Auskunft, eine Kopie oder den Widerruf einer freiwilligen Einwilligung wenden Sie sich an den Empfang. Verwenden Sie ausschließlich Testdaten.',
  accept:'Ich habe die Bedingungen gelesen und akzeptiere diese Übungsfassung.',
  evidence:'Ich willige freiwillig in Fotos zur Dokumentation des Zustands und des Arbeitsergebnisses für diese Aufnahme ein.',
  marketing:'Ich willige freiwillig in die Verwendung von Bildern dieses Paars für die öffentliche Präsentation der Studioarbeit ein.',
  optional:'Freiwillige Einwilligungen',optionalHelp:'Beide Entscheidungen sind getrennt. Sie können ohne eine Auswahl unterschreiben. Einen Widerruf können Sie dem Empfang mitteilen.',
  name:'Name der unterzeichnenden Person',signature:'Unterschrift',draw:'Mit Finger oder Stift im Feld unterschreiben.',clear:'Unterschrift neu zeichnen',
  submit:'Unterschreiben und Rückgabedatei erstellen',error:'Bitte die Bedingungen bestätigen, den Namen eintragen und im Feld unterschreiben.',
  done:'Unterschrieben. Übergeben Sie die Rückgabedatei dem Empfang. Dort wird Ihr Exemplar in der Kundenkarte gespeichert.',save:'Rückgabedatei sichern',
  version:'Fassung',number:'Kundennummer',yes:'Ja',no:'Nein',date:'Unterschrieben am (Gerätezeit)',received:'Im Studio erfasst am',copy:'Kundenexemplar',
 },
 ru:{
  title:'Условия приёмки · учебная редакция',terms:'Условия приёмки',
  termsBody:'Студия отдельно согласует с вами услуги, цену и изменения. Эта учебная редакция предназначена для проверки электронной приёмки. Её подписание не оформляет заказ или оплату.',
  privacy:'Уведомление об обработке данных',privacyBody:'В ходе проверки ReSchuhe сохраняет этот документ с номером клиента, редакцией текста, вашими решениями и подписью. За экземпляром, информацией о данных или отзывом добровольного согласия обратитесь к приёмщику. Используйте только учебные данные.',
  accept:'Я прочитал условия и принимаю эту учебную редакцию.',
  evidence:'Я добровольно соглашаюсь на съёмку состояния и результата работ по этой приёмке.',
  marketing:'Я добровольно соглашаюсь на использование фото этой пары для публичного показа работ студии.',
  optional:'Добровольные согласия',optionalHelp:'Каждое решение принимается отдельно. Можно подписать документ с обеими снятыми отметками. Для отзыва согласия обратитесь к приёмщику.',
  name:'Имя подписывающего',signature:'Подпись',draw:'Распишитесь пальцем или стилусом в поле ниже.',clear:'Нарисовать подпись заново',
  submit:'Подписать и подготовить файл для студии',error:'Подтвердите условия, укажите имя и поставьте подпись в поле.',
  done:'Подписано. Передайте файл приёмщику. После его приёма ваш экземпляр появится в карточке клиента.',save:'Сохранить файл для студии',
  version:'Редакция',number:'Номер клиента',yes:'Да',no:'Нет',date:'Подписано по часам устройства',received:'Принято в студии',copy:'Экземпляр клиента',
 }
};
export type SigningLocale=keyof typeof signingText;
export type Purpose='evidence'|'marketing';
export interface Snapshot {id:string;number:string;customer:string;version:string;locale:SigningLocale;text:typeof signingText.de}
export interface Issued {snapshot:Snapshot;digest:string;expiresAt:number}
export interface Signature {name:string;accepted:true;evidence:boolean;marketing:boolean;signedAt:number;strokes:[number,number][][]}
export interface Returned {snapshot:Snapshot;id:string;mac:string;digest:string;signature:Signature}
export interface Saved {snapshot:Snapshot;signature:Signature;receivedAt:number;withdrawn:Purpose[]}
export interface Summary {id:string;version:string;receivedAt:number}
