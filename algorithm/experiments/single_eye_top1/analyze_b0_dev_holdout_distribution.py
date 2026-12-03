"""Diagnose the archived 448 development/holdout difference without inference."""

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from retina_crop import crop_fundus, to_dict


SPLITS = ('dev', 'test')
ARMS = ('control', 'crop')
FIELDS = ('patient_id', 'eye', 'image_path', 'label', 'split', 'source_keywords')
METRICS = ('width', 'height', 'aspect', 'long_edge', 'pixels', 'bytes',
           'fundus_fraction', 'fill_ratio', 'removed_fraction', 'padding_fraction',
           'near_black_fraction')
ASPECT_EDGES = (0.95, 1.05, 1.25, 1.45, 1.6)
SIZE_EDGES = (1000, 1800, 2500, 3200)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def read_csv(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream))


def write_csv(path, rows):
    with path.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def verify_inputs(root):
    runs = root / 'runs'
    control_cv = runs / 'b0-448'
    crop_cv = runs / 'b0-448-retina-crop'
    control_test = runs / 'b0-448-holdout'
    crop_test = runs / 'b0-448-retina-crop-holdout'
    protocols = [read_json(path / 'protocol.json') for path in (control_cv, crop_cv)]
    comparison = read_json(crop_cv / 'comparison.json')['prediction_sha256']
    resolution = read_json(control_cv / 'comparison.json')['prediction_sha256']
    paths = {'dev': (control_cv / 'cv-b0.csv', crop_cv / 'cv-b0.csv'),
             'test': (control_test / 'holdout-b0.csv', crop_test / 'holdout-b0.csv')}
    require(resolution['448'] == comparison['control_448'], 'Control receipts disagree')
    expected = {
        paths['dev'][0]: comparison['control_448'],
        paths['dev'][1]: comparison['candidate_crop'],
        paths['test'][0]: read_json(control_test / 'holdout.json')['prediction_sha256'],
        paths['test'][1]: read_json(crop_test / 'holdout.json')['prediction_sha256'],
    }
    for name, field in (('manifest_reviewed.csv', 'manifest_sha256'),
                        ('fold_assignment_reviewed.csv', 'fold_sha256')):
        first, second = (p[field] for p in protocols)
        require(first == second, f'{name}: protocols disagree')
        expected[root / name] = first
    for path, sha in expected.items():
        with path.open('rb') as stream:
            require(hashlib.file_digest(stream, 'sha256').hexdigest() == sha,
                    f'Digest mismatch: {path}')
    audits = {'dev': crop_cv / 'crop-audit.json', 'test': crop_test / 'holdout-crop-audit.json'}
    return paths, audits, {p.relative_to(root).as_posix(): sha for p, sha in expected.items()}


def index(rows):
    indexed = {row['image_path']: row for row in rows}
    require(len(indexed) == len(rows), 'Duplicate image path')
    return indexed


def collect(root, images, paths, audits):
    manifest = read_csv(root / 'manifest_reviewed.csv')
    fold_rows = read_csv(root / 'fold_assignment_reviewed.csv')
    folds = {row['patient_id']: int(row['fold']) for row in fold_rows}
    require(len(folds) == len(fold_rows) and set(folds.values()) == set(range(5)), 'Invalid folds')
    patients = {s: {r['patient_id'] for r in manifest if r['split'] == s} for s in SPLITS}
    require(patients['dev'] <= set(folds) and not patients['dev'] & patients['test']
            and not patients['test'] & set(folds),
            'Invalid patient split')
    require({r['split'] for r in manifest} == set(SPLITS), 'Unexpected split')
    index(manifest)
    crop_config = read_json(audits['dev'])['crop_config']
    output = {}
    for split in SPLITS:
        rows = [r for r in manifest if r['split'] == split]
        first, second = [read_csv(path) for path in paths[split]]
        control, crop = index(first), index(second)
        require(set(control) == set(crop) == set(index(rows)), f'{split}: prediction coverage')
        audit = read_json(audits[split])
        records = audit['records']
        require(len(records) == audit['images'] == len(rows), f'{split}: audit coverage')
        if split == 'test':
            # The holdout runner writes the audit and predictions in manifest order.
            require([r['image_path'] for r in second] == [r['image_path'] for r in rows],
                    'Holdout order differs from locked manifest')
            by_path = dict(zip(crop, records, strict=True))
        else:
            by_path = index(records)
            require(set(by_path) == set(crop), 'Development audit paths differ from predictions')
        enriched = []
        for row in rows:
            key = row['image_path']
            require(all(row[f] == control[key][f] == crop[key][f] for f in FIELDS), key)
            record = by_path[key]
            status = record['status']
            box = record['box']
            path = images / key
            with Image.open(path) as source:
                width, height = source.size
                if split == 'test':
                    # Independently verify every positional record against the source pixels.
                    _, info = crop_fundus(source.convert('RGB'),
                                          margin_ratio=crop_config['margin_ratio'],
                                          detect_long_edge=crop_config['detect_long_edge'])
                    observed = to_dict(info)
                    require(json.loads(json.dumps(observed)) == record, f'Holdout crop audit: {key}')
                gray = ImageOps.contain(source.convert('L'), (256, 256), Image.Resampling.BILINEAR)
                near_black = float(np.mean(np.asarray(gray) <= 12))
            applied = None
            removed = None
            if status == 'cropped':
                left, top, right, bottom = box
                require(0 <= left < right <= width and 0 <= top < bottom <= height, f'Crop box: {key}')
                applied = box
                removed = record['removed_fraction']
                require(abs(removed - (1 - (right - left) * (bottom - top) / (width * height))) < 1e-8,
                        f'Crop area: {key}')
            enriched.append({
                **row, 'fold': folds.get(row['patient_id']), 'width': width, 'height': height,
                'aspect': width / height, 'long_edge': max(width, height), 'pixels': width * height,
                'bytes': path.stat().st_size, 'padding_fraction': 1 - min(width, height) / max(width, height),
                'near_black_fraction': near_black, 'crop_status': status, 'crop_reason': record['reason'],
                'audit_box': tuple(box) if box else None, 'applied_box': tuple(applied) if applied else None,
                'fundus_fraction': record['area_fraction'], 'fill_ratio': record['fill_ratio'],
                'removed_fraction': removed, 'control': control[key]['prediction'],
                'crop': crop[key]['prediction'],
                'control_probability': float(control[key]['probability']),
                'crop_probability': float(crop[key]['probability']),
            })
        output[split] = enriched
    return output


def describe(rows):
    summary = {}
    histograms = []
    for population in ('all', 'normal'):
        groups = {s: [r for r in rows[s] if population == 'all' or r['label'] == 'normal']
                  for s in SPLITS}
        summary[population] = {s: {'status': dict(Counter(r['crop_status'] for r in groups[s]))}
                               for s in SPLITS}
        for key in METRICS:
            values = {s: np.asarray([r[key] for r in groups[s] if r[key] is not None]) for s in SPLITS}
            edges = np.histogram_bin_edges(np.concatenate(list(values.values())), bins=16)
            for split, array in values.items():
                summary[population][split][key] = {
                    'n': len(array), 'quantiles': np.quantile(array, (0, .05, .25, .5, .75, .95, 1)).tolist(),
                }
                for lo, hi, n in zip(edges[:-1], edges[1:], np.histogram(array, edges)[0], strict=True):
                    histograms.append({'population': population, 'split': split, 'metric': key,
                                       'lo': float(lo), 'hi': float(hi), 'n': int(n), 'share': int(n) / len(array)})
        for split in SPLITS:
            for status in ('cropped', 'unchanged', 'fallback'):
                count = summary[population][split]['status'].get(status, 0)
                histograms.append({'population': population, 'split': split, 'metric': 'crop_status',
                                   'lo': status, 'hi': '', 'n': count, 'share': count / len(groups[split])})
    return summary, histograms


def band(value, edges):
    position = int(np.searchsorted(edges, value, side='right'))
    if position == 0:
        return f'<{edges[0]:g}'
    if position == len(edges):
        return f'>={edges[-1]:g}'
    return f'[{edges[position - 1]:g},{edges[position]:g})'


def strata(normal):
    reference = normal['dev']
    fundus_q = tuple(sorted(set(np.quantile([r['fundus_fraction'] for r in reference], [.2, .4, .6, .8]))))
    black_q = tuple(sorted(set(np.quantile([r['near_black_fraction'] for r in reference], [.2, .4, .6, .8]))))
    return {
        'aspect': lambda r: band(r['aspect'], ASPECT_EDGES),
        'long_edge': lambda r: band(r['long_edge'], SIZE_EDGES),
        'aspect_x_long_edge': lambda r: (band(r['aspect'], ASPECT_EDGES), band(r['long_edge'], SIZE_EDGES)),
        'exact_dimensions': lambda r: (r['width'], r['height']),
        'fundus_fraction': lambda r: band(r['fundus_fraction'], fundus_q),
        'near_black_fraction': lambda r: band(r['near_black_fraction'], black_q),
        'aspect_x_fundus': lambda r: (band(r['aspect'], ASPECT_EDGES), band(r['fundus_fraction'], fundus_q)),
        'crop_status': lambda r: r['crop_status'],
        'source_keywords': lambda r: r['source_keywords'],
        'patient_normal_eyes': lambda r: r['patient_normal_eyes'],
        'patient_other_labels': lambda r: r['patient_other_labels'],
    }


def group(rows, key):
    result = defaultdict(list)
    for row in rows:
        result[key(row)].append(row)
    return result


def outcomes(rows, label='diabetes'):
    return {arm: sum(r[arm] == label for r in rows) for arm in ARMS}


def standardize(dev, test):
    shared = dev.keys() & test.keys()
    require(bool(shared), 'No shared strata')
    n_d = sum(map(len, dev.values()))
    n_t = sum(map(len, test.values()))
    pairs = [(dev[k], test[k]) for k in sorted(shared, key=str)]
    n_dm = sum(len(d) for d, _ in pairs)
    n_tm = sum(len(t) for _, t in pairs)
    adjusted_events = sum(len(t) * outcomes(d)['control'] / len(d) for d, t in pairs)
    base = sum(outcomes(d)['control'] for d in dev.values()) / n_d
    target = sum(outcomes(t)['control'] for t in test.values()) / n_t
    base_matched = sum(outcomes(d)['control'] for d, _ in pairs) / n_dm
    target_matched = sum(outcomes(t)['control'] for _, t in pairs) / n_tm
    adjusted_matched = adjusted_events / n_tm
    weight_squares = sum(len(t) ** 2 / len(d) for d, t in pairs)
    full_adjusted = adjusted_matched if n_tm == n_t else None
    return {
        'shared_strata': len(shared), 'dev_matched_n': n_dm, 'holdout_matched_n': n_tm,
        'dev_total_n': n_d, 'holdout_total_n': n_t, 'unmatched_holdout_strata': len(test.keys() - dev.keys()),
        'minimum_dev_stratum_n': min(len(d) for d, _ in pairs),
        'max_normalized_weight': max(len(t) / len(d) * n_dm / n_tm for d, t in pairs),
        'effective_development_n': n_tm ** 2 / weight_squares,
        'observed_dev': base, 'observed_holdout': target, 'observed_gap': target - base,
        'shared_dev': base_matched, 'shared_holdout': target_matched,
        'shared_reweighted_dev': adjusted_matched, 'shared_composition': adjusted_matched - base_matched,
        'shared_residual': target_matched - adjusted_matched,
        'full_reweighted_dev': full_adjusted,
        'full_composition': full_adjusted - base if full_adjusted is not None else None,
        'full_residual': target - full_adjusted if full_adjusted is not None else None,
        'full_adjusted_bounds': [adjusted_events / n_t, (adjusted_events + (n_t - n_tm)) / n_t],
    }


def bootstrap(dev, test, key, replicates=4000):
    keys = sorted({key(r) for r in dev} | {key(r) for r in test}, key=str)
    columns = {k: i for i, k in enumerate(keys)}
    rng = np.random.default_rng(42)
    samples = []
    for rows in (dev, test):
        patients = group(rows, lambda r: r['patient_id'])
        counts = np.zeros((len(patients), len(keys), 2), dtype=int)
        for i, patient_rows in enumerate(patients.values()):
            for row in patient_rows:
                j = columns[key(row)]
                counts[i, j] += (1, row['control'] == 'diabetes')
        sample = np.zeros((replicates, len(keys), 2), dtype=int)
        for i in range(replicates):
            sample[i] = counts[rng.integers(len(patients), size=len(patients))].sum(axis=0)
        samples.append(sample)
    (dn, de), (tn, te) = (sample.transpose(2, 0, 1) for sample in samples)
    valid = ~np.any((dn == 0) & (tn > 0), axis=1)
    rate = np.divide(de, dn, out=np.zeros(dn.shape), where=dn > 0)
    adjusted = (rate * tn).sum(axis=1) / tn.sum(axis=1)
    base = de.sum(axis=1) / dn.sum(axis=1)
    target = te.sum(axis=1) / tn.sum(axis=1)
    intervals = {name: np.quantile(values[valid], [.025, .975]).tolist()
                 for name, values in {'composition': adjusted - base, 'residual': target - adjusted,
                                      'gap': target - base}.items()}
    return {'replicates': replicates, 'with_support': int(valid.sum()), 'seed': 42, 'intervals': intervals}


def analyze(rows):
    normal = {}
    summary = {}
    for split, data in rows.items():
        by_patient = group(data, lambda r: r['patient_id'])
        normal[split] = [r for r in data if r['label'] == 'normal']
        for r in normal[split]:
            peer_labels = [p['label'] for p in by_patient[r['patient_id']] if p is not r]
            r['patient_other_labels'] = ','.join(sorted(peer_labels)) or '(one included eye)'
            r['patient_normal_eyes'] = 1 + peer_labels.count('normal')
        dr = [r for r in data if r['label'] == 'diabetes']
        summary[split] = {
            'images': len(data), 'patients': len(by_patient), 'normal_n': len(normal[split]),
            'normal_to_dr': outcomes(normal[split]), 'dr_n': len(dr), 'dr_to_normal': outcomes(dr, 'normal'),
            'label_counts': dict(Counter(r['label'] for r in data)),
            'non_dr_to_dr_by_label': {label: {'n': len(items), **outcomes(items)}
                                      for label, items in group(data, lambda r: r['label']).items()
                                      if label != 'diabetes'},
            'dr_to_normal_by_keyword': {key: {'n': len(items), **outcomes(items, 'normal')}
                                        for key, items in group(dr, lambda r: r['source_keywords']).items()},
            'normal_fp_patients': {arm: len({r['patient_id'] for r in normal[split] if r[arm] == 'diabetes'})
                                   for arm in ARMS},
            'normal_patients': len({r['patient_id'] for r in normal[split]}),
            'normal_to_dr_by_fold': {str(f): {'n': len(items), **outcomes(items)}
                                     for f, items in group(normal[split], lambda r: r['fold']).items()},
            'normal_transitions': dict(Counter(
                f"{r['control'] == 'diabetes'}->{r['crop'] == 'diabetes'}" for r in normal[split])),
            'dr_to_normal_transitions': dict(Counter(
                f"{r['control'] == 'normal'}->{r['crop'] == 'normal'}" for r in dr)),
        }
    keys = strata(normal)
    estimates = {}
    detail = []
    for name, key in keys.items():
        groups = {s: group(normal[s], key) for s in SPLITS}
        estimates[name] = standardize(groups['dev'], groups['test'])
        for level in sorted(groups['dev'].keys() | groups['test'].keys(), key=str):
            for s in SPLITS:
                items = groups[s].get(level, [])
                errors = outcomes(items)
                detail.append({'feature': name, 'level': str(level), 'split': s, 'n': len(items),
                               'patients': len({r['patient_id'] for r in items}), **errors,
                               'control_rate': errors['control'] / len(items) if items else None,
                               'crop_rate': errors['crop'] / len(items) if items else None})
    estimates['aspect']['patient_bootstrap'] = bootstrap(normal['dev'], normal['test'], keys['aspect'])
    return summary, estimates, detail


def histogram_image(histograms, population, output):
    metrics = (*METRICS, 'crop_status')
    canvas = Image.new('RGB', (1350, 970), 'white')
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default(size=14)
    heading = ImageFont.load_default(size=22)
    colors = ('#34699a', '#ad5b35')
    draw.text((28, 14), f'B0 input distributions | {population}', '#1c2d3c', font=heading)
    for idx, (color, label) in enumerate(zip(colors, ('Development', 'Holdout'), strict=True)):
        draw.rectangle((32 + idx * 160, 55, 47 + idx * 160, 65), fill=color)
        draw.text((52 + idx * 160, 51), label, '#1c2d3c', font=font)
    for i, metric in enumerate(metrics):
        x, y = 29 + i % 3 * 445, 90 + i // 3 * 220
        data = [[r for r in histograms if (r['population'], r['split'], r['metric']) ==
                 (population, s, metric)] for s in SPLITS]
        maximum = max(r['share'] for block in data for r in block)
        x0, y0, bar_width = x + 48, y + 175, 341 / len(data[0])
        draw.text((x, y), metric.replace('_', ' '), '#1c2d3c', font=heading)
        for ratio in (0, .5, 1):
            yy = y0 - ratio * 134
            draw.line((x0, yy, x0 + 341, yy), fill='#d6dde3')
            draw.text((x, yy - 7), f'{maximum * ratio:.0%}', '#374f63', font=font)
        for j, block in enumerate(data):
            for k, row in enumerate(block):
                xx = x0 + k * bar_width + j * bar_width / 2
                if row['share']:
                    draw.rectangle((xx, y0 - row['share'] / maximum * 134, xx + bar_width / 2 - 1, y0),
                                   fill=colors[j])
        if metric == 'crop_status':
            for k, row in enumerate(data[0]):
                draw.text((x0 + k * bar_width + 4, y0 + 8), row['lo'], '#374f63', font=font)
        else:
            draw.text((x0, y0 + 8), f"{data[0][0]['lo']:.4g}", '#374f63', font=font)
            draw.text((x0 + 341, y0 + 8), f"{data[0][-1]['hi']:.4g}", '#374f63', font=font, anchor='ra')
    canvas.save(output)


def case_panels(rows, images, out):
    groups = {}
    for split, data in rows.items():
        normal = [r for r in data if r['label'] == 'normal']
        dr = [r for r in data if r['label'] == 'diabetes']
        cases = {
            'control-fp': [r for r in normal if r['control'] == 'diabetes'],
            'crop-fp': [r for r in normal if r['crop'] == 'diabetes'],
            'dr-new-to-normal': [r for r in dr if r['control'] != 'normal' and r['crop'] == 'normal'],
            'dr-resolved-to-normal': [r for r in dr if r['control'] == 'normal' and r['crop'] != 'normal'],
        }
        for label, items in cases.items():
            items.sort(key=lambda r: (r['near_black_fraction'], r['image_path']))
            if split == 'dev' and len(items) > 12:
                items = [items[i] for i in np.linspace(0, len(items) - 1, 12, dtype=int)]
            groups[f'{split}-{label}'] = items
    notes = []
    font = ImageFont.load_default(size=14)
    for label, items in groups.items():
        for start in range(0, len(items), 12):
            page = items[start:start + 12]
            filename = f'{label}-{start // 12 + 1:02}.jpg'
            canvas = Image.new('RGB', (1390, 57 + 210 * ((len(page) + 2) // 3)), '#111a22')
            draw = ImageDraw.Draw(canvas)
            draw.text((12, 10), f'{label} | {start+1}-{start+len(page)} / {len(items)} | '
                                  'Left: original input  Right: archived crop input', 'white',
                      font=ImageFont.load_default(size=21))
            for i, row in enumerate(page):
                x, y = 12 + i % 3 * 460, 48 + i // 3 * 210
                with Image.open(images / row['image_path']) as source:
                    original = source.convert('RGB')
                    candidate = original.crop(row['applied_box']) if row['applied_box'] else original
                    for j, version in enumerate((original, candidate)):
                        tile = ImageOps.contain(version, (161, 161), Image.Resampling.BILINEAR)
                        tile = ImageOps.pad(tile, (161, 161), color=0)
                        canvas.paste(tile, (x + j * 168, y))
                file = Path(row['image_path']).name
                draw.text((x, y + 165), f"{file}  {row['control']} > {row['crop']}", 'white', font=font)
                draw.text((x, y + 182),
                          f"{row['width']}x{row['height']}  black {row['near_black_fraction']:.0%}  {row['crop_status']}",
                          '#b9cada', font=font)
                notes.append({'page': filename, 'position': i + 1, 'image_path': row['image_path'],
                              'source_keywords': row['source_keywords'], 'control': row['control'],
                              'crop': row['crop'], 'crop_status': row['crop_status'],
                              'near_black_fraction': row['near_black_fraction']})
            canvas.save(out / filename, quality=91)
    write_csv(out / 'case-index.csv', notes)
    return {label: len(items) for label, items in groups.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifacts', type=Path)
    parser.add_argument('images', type=Path, help='Root above the Training_Dataset paths in the manifest')
    args = parser.parse_args()
    paths, audits, digests = verify_inputs(args.artifacts)
    rows = collect(args.artifacts, args.images, paths, audits)
    print('Verified and joined archived inputs', flush=True)
    summary, histograms = describe(rows)
    outcomes_summary, reweighting, detail = analyze(rows)
    out = args.artifacts / 'runs' / 'b0-dev-holdout-distribution'
    cases = out / 'cases'
    cases.mkdir(parents=True, exist_ok=True)
    for split, data in rows.items():
        fields = (*FIELDS, 'fold', *METRICS, 'crop_status', 'crop_reason', 'audit_box', 'applied_box',
                  *ARMS, 'control_probability', 'crop_probability', 'patient_normal_eyes', 'patient_other_labels')
        write_csv(out / f'{split}-images.csv', [{key: row.get(key) for key in fields} for row in data])
    write_csv(out / 'histograms.csv', histograms)
    write_csv(out / 'false-positive-strata.csv', detail)
    for population in ('all', 'normal'):
        histogram_image(histograms, population, out / f'{population}-histograms.png')
    case_counts = case_panels(rows, args.images, cases)
    (out / 'analysis.json').write_text(json.dumps({
        'source_sha256': digests, 'outcomes': outcomes_summary, 'distributions': summary,
        'reweighting': reweighting, 'case_counts': case_counts,
        'quantile_order': [0, .05, .25, .5, .75, .95, 1],
        'aspect_bin_edges': ASPECT_EDGES, 'long_edge_bin_edges': SIZE_EDGES,
    }, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(out)


if __name__ == '__main__':
    main()
