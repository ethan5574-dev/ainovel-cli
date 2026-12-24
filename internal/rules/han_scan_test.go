package rules

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"unicode"
)

// hanAllowedFiles lists the ONLY non-test Go files permitted to retain Han string literals
// (per docs/vi-en-language-spec.md §4 whitelist). Every retained Han literal must also be
// documented by a `han-whitelist:` comment on the same line, immediately preceding line, or
// enclosing declaration/block header.
var hanAllowedFiles = map[string]bool{
	"internal/domain/chapter.go":          true, // legacy Chinese chapter heading regex
	"internal/stylestat/stylestat.go":     true, // legacy Chinese chapter heading regex
	"internal/store/session.go":           true, // legacy Chinese chapter task regex
	"internal/tools/premise_structure.go": true, // legacy Chinese premise headings
	"internal/host/resume.go":             true, // legacy Chinese premise section heading
	"internal/agents/ctxpack/strategy.go": true, // legacy Chinese checkpoint task heading
	"internal/rules/snapshot.go":          true, // legacy v2 defaults for A5 migration
}

func containsHanRune(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func hasWhitelistComment(fset *token.FileSet, comments []*ast.CommentGroup, targetLine, declLine int, declDoc *ast.CommentGroup) bool {
	if declDoc != nil && strings.Contains(declDoc.Text(), "han-whitelist:") {
		return true
	}
	for _, cg := range comments {
		for _, c := range cg.List {
			if !strings.Contains(c.Text, "han-whitelist:") {
				continue
			}
			cLine := fset.Position(c.Pos()).Line
			if cLine == targetLine || cLine == targetLine-1 || (declLine > 0 && (cLine == declLine || cLine == declLine-1)) {
				return true
			}
		}
	}
	return false
}

func enclosingGenDecl(decls []ast.Decl, pos token.Pos) *ast.GenDecl {
	for _, d := range decls {
		if gd, ok := d.(*ast.GenDecl); ok && pos >= gd.Pos() && pos <= gd.End() {
			return gd
		}
	}
	return nil
}

func TestNoUnexpectedHanStringLiterals(t *testing.T) {
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve caller path")
	}
	repoRoot := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "..", ".."))

	fset := token.NewFileSet()
	var violations []string

	err := filepath.WalkDir(repoRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(repoRoot, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			switch rel {
			case ".git", "node_modules", "output", "internal/web/webui", "internal/web/webui-src":
				return filepath.SkipDir
			}
			if d.Name() == "node_modules" || d.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(rel, ".go") || strings.HasSuffix(rel, "_test.go") {
			return nil
		}

		file, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
		if err != nil {
			t.Errorf("parse %s: %v", rel, err)
			return nil
		}

		ast.Inspect(file, func(n ast.Node) bool {
			node, ok := n.(*ast.BasicLit)
			if !ok || (node.Kind != token.STRING && node.Kind != token.CHAR) {
				return true
			}
			val, err := strconv.Unquote(node.Value)
			if err != nil {
				val = node.Value
			}
			if !containsHanRune(val) {
				return false
			}
			line := fset.Position(node.Pos()).Line
			if !hanAllowedFiles[rel] {
				violations = append(violations, rel+":"+strconv.Itoa(line)+": unexpected Han literal outside whitelist: "+node.Value)
				return false
			}
			var declLine int
			var declDoc *ast.CommentGroup
			if gd := enclosingGenDecl(file.Decls, node.Pos()); gd != nil {
				declLine = fset.Position(gd.Pos()).Line
				declDoc = gd.Doc
			}
			if !hasWhitelistComment(fset, file.Comments, line, declLine, declDoc) {
				violations = append(violations, rel+":"+strconv.Itoa(line)+": whitelisted file missing `// han-whitelist:` comment: "+node.Value)
			}
			return false
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk repo: %v", err)
	}
	if len(violations) > 0 {
		t.Fatalf("found %d unexpected Han literal(s):\n%s", len(violations), strings.Join(violations, "\n"))
	}
}
