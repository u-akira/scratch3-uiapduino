// Expression IR deliberately describes Scratch values, not C/RISC-V types.
// The current backend lowers `number` to checked signed 32-bit operations.
export const expressionValueTypes = Object.freeze({
    NUMBER: 'number',
    BOOLEAN: 'boolean'
});
export const expressionIrVersion = 2;

const binaryOperators = new Set([
    'add', 'subtract', 'multiply', 'divide', 'mod',
    'equals', 'lt', 'gt', 'and', 'or'
]);

export function numberExpression(value, sourceBlockId) {
    return {type: 'number', valueType: 'number', value, sourceBlockId};
}

export function booleanExpression(value, sourceBlockId) {
    return {type: 'boolean', valueType: 'boolean', value, sourceBlockId};
}

export function variableExpression(variableId, valueType = 'number', sourceBlockId) {
    return {type: 'variable', valueType, variableId, sourceBlockId};
}

export function binaryExpression(operator, left, right, valueType, sourceBlockId) {
    return {type: 'binary', operator, left, right, valueType, sourceBlockId};
}

export function unaryExpression(operator, operand, valueType, sourceBlockId) {
    return {type: 'unary', operator, operand, valueType, sourceBlockId};
}

export function validateExpression(expression, variables = new Map(), path = 'expression') {
    const fail = message => ({valid: false, path, message});
    if (!expression || typeof expression !== 'object' || Array.isArray(expression)) return fail('expected expression node');
    if (typeof expression.sourceBlockId !== 'string' || !expression.sourceBlockId) return fail('missing sourceBlockId');
    if (!Object.values(expressionValueTypes).includes(expression.valueType)) return fail('unsupported valueType');
    if (expression.type === 'number') {
        if (expression.valueType !== 'number' || typeof expression.value !== 'number' || !Number.isFinite(expression.value)) return fail('invalid numeric literal');
        return {valid: true, valueType: 'number'};
    }
    if (expression.type === 'boolean') {
        if (expression.valueType !== 'boolean' || typeof expression.value !== 'boolean') return fail('invalid boolean literal');
        return {valid: true, valueType: 'boolean'};
    }
    if (expression.type === 'variable') {
        const variable = variables instanceof Map ? variables.get(expression.variableId) : variables[expression.variableId];
        if (!variable) return fail(`unknown variable ID ${String(expression.variableId)}`);
        if (variable.valueType !== expression.valueType) return fail('variable valueType mismatch');
        return {valid: true, valueType: expression.valueType};
    }
    if (expression.type === 'unary') {
        const child = validateExpression(expression.operand, variables, `${path}.operand`);
        if (!child.valid) return child;
        const expected = expression.operator === 'not' ? 'boolean' : 'number';
        if (!['not', 'negate'].includes(expression.operator) || child.valueType !== expected || expression.valueType !== expected) return fail('invalid unary operator or operand type');
        return {valid: true, valueType: expected};
    }
    if (expression.type === 'binary') {
        const left = validateExpression(expression.left, variables, `${path}.left`);
        if (!left.valid) return left;
        const right = validateExpression(expression.right, variables, `${path}.right`);
        if (!right.valid) return right;
        if (!binaryOperators.has(expression.operator)) return fail('unsupported binary operator');
        const logical = ['and', 'or'].includes(expression.operator);
        const comparison = ['equals', 'lt', 'gt'].includes(expression.operator);
        const operandType = logical ? 'boolean' : 'number';
        const resultType = logical || comparison ? 'boolean' : 'number';
        if (left.valueType !== operandType || right.valueType !== operandType || expression.valueType !== resultType) return fail('binary operand valueType mismatch');
        return {valid: true, valueType: resultType};
    }
    return fail(`unsupported expression node type ${String(expression.type)}`);
}

export function validateProgramIR(ir, variables = new Map()) {
    if (!ir || ir.version !== expressionIrVersion || !Array.isArray(ir.scripts) || ir.scripts.length !== 1) {
        return {valid: false, path: 'ir', message: `expected IR version ${expressionIrVersion} with one script`};
    }
    const script = ir.scripts[0];
    if (script.event !== 'greenFlag' || !Array.isArray(script.body)) return {valid: false, path: 'scripts[0]', message: 'expected greenFlag script body'};
    const visit = (nodes, path) => {
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            const nodePath = `${path}[${i}]`;
            if (!node || typeof node !== 'object' || typeof node.sourceBlockId !== 'string' || !node.sourceBlockId) return {valid: false, path: nodePath, message: 'invalid statement node provenance'};
            for (const key of ['condition', 'value', 'count', 'seconds', 'brightness', 'index', 'offset', 'step']) {
                const candidate = node[key];
                if (candidate && typeof candidate === 'object' && candidate.type) {
                    const checked = validateExpression(candidate, variables, `${nodePath}.${key}`);
                    if (!checked.valid) return checked;
                }
            }
            if (node.body !== undefined) {
                if (!Array.isArray(node.body)) return {valid: false, path: `${nodePath}.body`, message: 'expected statement list'};
                const nested = visit(node.body, `${nodePath}.body`);
                if (!nested.valid) return nested;
            }
            if (node.elseBody !== undefined) {
                if (!Array.isArray(node.elseBody)) return {valid: false, path: `${nodePath}.elseBody`, message: 'expected statement list'};
                const nested = visit(node.elseBody, `${nodePath}.elseBody`);
                if (!nested.valid) return nested;
            }
        }
        return {valid: true};
    };
    return visit(script.body, 'scripts[0].body');
}

export function lowerExpressionToC(expression, variables = new Map()) {
    const checked = validateExpression(expression, variables);
    if (!checked.valid) throw new Error(`Invalid expression IR at ${checked.path}: ${checked.message}`);
    const emit = node => {
        if (node.type === 'number') {
            if (!Number.isInteger(node.value) || node.value < -2147483648 || node.value > 2147483647) throw new Error(`Numeric literal at ${node.sourceBlockId} is outside the Phase 1 integer range.`);
            if (node.value === -2147483648) return '(-2147483647 - 1)';
            return String(node.value);
        }
        if (node.type === 'boolean') return node.value ? '1' : '0';
        if (node.type === 'variable') {
            const symbol = variables instanceof Map ? variables.get(node.variableId).cName : variables[node.variableId].cName;
            if (!/^v_[A-Za-z0-9_]+$/.test(symbol || '')) throw new Error(`Invalid C symbol for variable ID ${node.variableId}.`);
            return symbol;
        }
        if (node.type === 'unary') return node.operator === 'not' ? `(!${emit(node.operand)})` : `uiap_i32_neg(${emit(node.operand)})`;
        const left = emit(node.left);
        const right = emit(node.right);
        const checkedOperators = {add: 'add', subtract: 'sub', multiply: 'mul', divide: 'div_exact', mod: 'mod'};
        if (checkedOperators[node.operator]) return `uiap_i32_${checkedOperators[node.operator]}(${left}, ${right})`;
        const symbols = {equals: '==', lt: '<', gt: '>', and: '&&', or: '||'};
        return `((${left}) ${symbols[node.operator]} (${right}))`;
    };
    return emit(expression);
}

export function checkedArithmeticC() {
    return [
        'static void uiap_runtime_fault(void) { for (;;) { } }',
        'static u32 uiap_udiv(u32 n,u32 d,u32 *r) { u32 q=0u,rem=0u,i; if(!d) uiap_runtime_fault(); for(i=32u;i>0u;--i) { rem=(rem<<1)|((n>>(i-1u))&1u); if(rem>=d) { rem-=d; q|=(1u<<(i-1u)); } } *r=rem; return q; }',
        'static int uiap_i32_add(int a,int b) { if ((b>0 && a>2147483647-b)||(b<0 && a<(-2147483647-1)-b)) uiap_runtime_fault(); return a+b; }',
        'static int uiap_i32_sub(int a,int b) { if ((b<0 && a>2147483647+b)||(b>0 && a<(-2147483647-1)+b)) uiap_runtime_fault(); return a-b; }',
        'static int uiap_i32_neg(int a) { if (a==(-2147483647-1)) uiap_runtime_fault(); return -a; }',
        'static int uiap_i32_mul(int a,int b) { u32 x=(u32)a, y=(u32)b, acc=0u, limit=((a<0) != (b<0))?0x80000000u:0x7FFFFFFFu; if(a<0)x=0u-x; if(b<0)y=0u-y; while(y) { if(y&1u) { if(acc>limit-x) uiap_runtime_fault(); acc+=x; } y>>=1; if(y) { if(x>limit/2u) uiap_runtime_fault(); x<<=1; } } if(((a<0)!=(b<0)) && acc) { if(acc==0x80000000u) return (-2147483647-1); return -(int)acc; } return (int)acc; }',
        'static int uiap_i32_div_exact(int a,int b) { u32 r,q,ua=(u32)a,ub=(u32)b; if(!b || (a==(-2147483647-1) && b==-1)) uiap_runtime_fault(); if(a<0)ua=0u-ua; if(b<0)ub=0u-ub; q=uiap_udiv(ua,ub,&r); if(r) uiap_runtime_fault(); if((a<0)!=(b<0)) { if(q==0x80000000u) return (-2147483647-1); return -(int)q; } return (int)q; }',
        'static int uiap_i32_mod(int a,int b) { u32 r,q,ua=(u32)a,ub=(u32)b; if(!b || (a==(-2147483647-1) && b==-1)) uiap_runtime_fault(); if(a<0)ua=0u-ua; if(b<0)ub=0u-ub; q=uiap_udiv(ua,ub,&r); (void)q; if(r && ((a<0)!=(b<0))) r=ub-r; if((b<0) && r) { if(r==0x80000000u) return (-2147483647-1); return -(int)r; } return (int)r; }'
    ].join('\n');
}
