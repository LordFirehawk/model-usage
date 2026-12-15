import AppKit

/// Draws the status-item image: one app/provider icon at the left, then a grid of text rows.
///
/// ```
/// 1 line      2 lines     3 lines        4 lines
/// [icon] A    [icon] A    [icon] A  C    [icon] A  C
///             [icon] B           B              B  D
/// ```
/// Columns hold up to `MenuBarTitle.rowsPerColumn` rows and are filled top-to-bottom, then left-to-right. Each
/// column is as wide as its widest row; columns sit `columnGap` apart. Rows share one height, so C lines up with A.
struct MenuBarDisplay {
    static let iconSize: CGFloat = 13
    static let leading: CGFloat = 4
    static let iconGap: CGFloat = 5
    static let trailing: CGFloat = 4
    static let columnGap: CGFloat = 8

    let size: NSSize
    let iconFrame: NSRect
    /// One frame per line, in line order (column-major: A, B, C, D).
    let rowFrames: [NSRect]
    /// The horizontal extent of each column, left to right.
    let columnFrames: [NSRect]
    private let rows: [NSAttributedString]

    init(columns: [[String]], height: CGFloat) {
        let columns = columns.filter { !$0.isEmpty }
        let lines = columns.flatMap { $0 }
        let maxRows = columns.map(\.count).max() ?? 1
        let font = NSFont.monospacedDigitSystemFont(ofSize: maxRows > 1 ? 9 : 11, weight: .medium)
        rows = lines.map { NSAttributedString(string: $0, attributes: [.font: font, .foregroundColor: NSColor.black]) }
        let rowHeight = ceil(rows.map { $0.size().height }.max() ?? 0)
        let blockHeight = rowHeight * CGFloat(maxRows)
        let top = (height - blockHeight) / 2 + blockHeight

        var frames: [NSRect] = []
        var columnRects: [NSRect] = []
        var x = Self.leading + Self.iconSize + Self.iconGap
        var lineIndex = 0
        for (columnIndex, column) in columns.enumerated() {
            if columnIndex > 0 { x += Self.columnGap }
            let columnRows = rows[lineIndex ..< lineIndex + column.count]
            let width = ceil(columnRows.map { $0.size().width }.max() ?? 0)
            for row in 0 ..< column.count {
                frames.append(NSRect(x: x, y: top - CGFloat(row + 1) * rowHeight, width: width, height: rowHeight))
            }
            columnRects.append(NSRect(x: x, y: top - blockHeight, width: width, height: blockHeight))
            x += width
            lineIndex += column.count
        }
        rowFrames = frames
        columnFrames = columnRects
        size = NSSize(width: x + Self.trailing, height: height)
        iconFrame = NSRect(x: Self.leading, y: (height - Self.iconSize) / 2, width: Self.iconSize, height: Self.iconSize)
    }

    init(title: MenuBarTitle, height: CGFloat) {
        self.init(columns: title.columns, height: height)
    }

    /// The rounded backdrop behind the icon and text: full width, a little shorter than the bar, centred.
    var backdropFrame: NSRect {
        let content = max(rowFrames.reduce(NSRect.null) { $0.union($1) }.height, iconFrame.height)
        let height = min(size.height - 2, content + 6)
        return NSRect(x: 0, y: (size.height - height) / 2, width: size.width, height: height)
    }

    /// A template image (system ink, no backdrop) unless a custom `ink` or a `backdrop` is given; then the
    /// icon, text and backdrop are drawn in explicit colours so the backdrop is not tinted along with the text.
    func image(providerID: String?, ink: NSColor? = nil, backdrop: MenuBarBackdrop? = nil) -> NSImage {
        let icon = ProviderIcon.image(for: providerID, size: iconFrame.size)
        guard ink != nil || backdrop != nil else {
            let image = NSImage(size: size, flipped: false) { _ in
                icon?.draw(in: iconFrame)
                for (row, frame) in zip(rows, rowFrames) {
                    row.draw(in: frame)
                }
                return true
            }
            image.isTemplate = true
            return image
        }
        let color = ink ?? backdrop?.ink ?? .labelColor
        let tintedIcon = ProviderIcon.tint(icon, with: color)
        let inked = rows.map { row -> NSAttributedString in
            let copy = NSMutableAttributedString(attributedString: row)
            copy.addAttribute(.foregroundColor, value: color, range: NSRange(location: 0, length: copy.length))
            return copy
        }
        let pill = backdropFrame
        let image = NSImage(size: size, flipped: false) { _ in
            if let backdrop {
                let radius = min(6, pill.height / 2)
                let path = NSBezierPath(roundedRect: pill.insetBy(dx: 0.25, dy: 0.25), xRadius: radius, yRadius: radius)
                backdrop.fill.setFill()
                path.fill()
                backdrop.stroke.setStroke()
                path.lineWidth = 0.5
                path.stroke()
            }
            tintedIcon?.draw(in: iconFrame)
            for (row, frame) in zip(inked, rowFrames) {
                row.draw(in: frame)
            }
            return true
        }
        image.isTemplate = false
        return image
    }
}

/// A translucent pill behind the status item so the text stays legible on busy wallpapers. `dark` is used when
/// the menu bar draws light text (dark appearance), `light` when it draws dark text.
enum MenuBarBackdrop: Equatable {
    case dark, light

    init(appearance: NSAppearance) {
        self = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .dark : .light
    }

    var fill: NSColor {
        switch self {
        case .dark: return NSColor(white: 0.08, alpha: 0.62)
        case .light: return NSColor(white: 1, alpha: 0.72)
        }
    }

    var stroke: NSColor {
        switch self {
        case .dark: return NSColor(white: 1, alpha: 0.14)
        case .light: return NSColor(white: 0, alpha: 0.10)
        }
    }

    /// Automatic ink on this backdrop.
    var ink: NSColor {
        switch self {
        case .dark: return .white
        case .light: return NSColor(white: 0.08, alpha: 1)
        }
    }
}
