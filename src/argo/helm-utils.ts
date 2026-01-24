import * as path from 'path';

/**
 * Chart ディレクトリを見つける (templates/ ディレクトリの親)
 * @param filePath Helmテンプレートファイルのパス
 * @returns Chartルートディレクトリのパス、見つからない場合はundefined
 */
export function findChartDirectory(filePath: string): string | undefined {
    let dir = path.dirname(filePath);

    // templates ディレクトリを見つけるまで親をたどる
    while (dir !== path.dirname(dir)) {
        if (path.basename(dir) === 'templates') {
            return path.dirname(dir);  // Chart ルートディレクトリ
        }
        dir = path.dirname(dir);
    }

    return undefined;
}
