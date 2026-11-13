import Foundation
import PDFKit

let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let doc = PDFDocument(url: url), doc.pageCount > 0 else { exit(1) }
let pages = (0..<doc.pageCount).compactMap { doc.page(at: $0)?.string }
guard pages.count == doc.pageCount else { exit(1) }
FileHandle.standardOutput.write(try JSONEncoder().encode(pages))
